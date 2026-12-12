import { createHash, randomBytes } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { JwtService } from '@nestjs/jwt';
import { verify } from 'argon2';
import { DatabaseService } from '../database.service';
import { canAccessStore, type AccessContext } from './policy';
import { hashPosCode, validPosCode } from './pos-code';
import { suggestedWebPosStore } from './web-pos-store';

const refreshLifetimeMs = 30 * 24 * 60 * 60 * 1000;
const userInclude = {
  role: { include: { permissions: { include: { permission: true } } } },
  stores: true,
} as const;

function tokenHash(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

@Injectable()
export class AuthService {
  // Short, single-use handoff between two tabs. No password or long-lived token in URLs.
  private readonly webPosLaunches = new Map<string, { userId: string; posDeviceId?: string; expiresAt: number; source: 'CABINET' | 'PASSWORD' }>();
  private readonly scanAttempts = new Map<string, { count: number; until: number }>();
  constructor(private readonly db: DatabaseService, private readonly jwt: JwtService) {}

  async createWebPosLaunch(access: AccessContext, source: 'CABINET' | 'PASSWORD' = 'CABINET') {
    const current = await this.context(access.userId, access.posDeviceId);
    if (!current.permissions.includes('sales.create')) throw new ForbiddenException('POS sales permission required');
    const now = Date.now();
    for (const [key, entry] of this.webPosLaunches) {
      if (entry.expiresAt <= now) this.webPosLaunches.delete(key);
    }
    const previous = [...this.webPosLaunches].filter(([, entry]) => entry.userId === current.userId);
    for (const [key] of previous.slice(0, Math.max(0, previous.length - 4))) this.webPosLaunches.delete(key);
    const launchToken = randomBytes(32).toString('base64url');
    this.webPosLaunches.set(tokenHash(launchToken), { userId: current.userId, posDeviceId: access.posDeviceId, expiresAt: now + 120_000, source });
    return { launchToken };
  }

  private async webPosAccess(launchToken: string, consume = false) {
    const key = tokenHash(launchToken);
    const entry = this.webPosLaunches.get(key);
    if (!entry || entry.expiresAt <= Date.now()) {
      this.webPosLaunches.delete(key);
      throw new UnauthorizedException('Откройте веб-кассу заново из личного кабинета.');
    }
    if (consume) this.webPosLaunches.delete(key);
    const access = await this.context(entry.userId, entry.posDeviceId);
    if (!access.permissions.includes('sales.create')) throw new ForbiddenException('POS sales permission required');
    return { ...access, launchSource: entry.source };
  }

  async webPosContext(launchToken: string) {
    const access = await this.webPosAccess(launchToken);
    const available = await this.db.store.findMany({
      where: { status: 'ACTIVE', deletedAt: null, id: access.allStores ? undefined : { in: access.storeIds } },
      select: { id: true, code: true, name: true }, orderBy: { name: 'asc' },
    });
    const shifts = await this.db.cashShift.findMany({
      where: { storeId: { in: available.map(store => store.id) }, status: 'OPEN', archivedAt: null },
      select: { storeId: true, openedById: true, sharedDrawer: true },
    });
    const personal = await this.db.employeeShift.findMany({ where: { employeeId: access.userId, storeId: { in: available.map(store => store.id) }, status: 'OPEN' }, select: { storeId: true } });
    const stores = available.map(store => ({ ...store,
      hasOpenShift: shifts.some(shift => shift.storeId === store.id),
      hasOwnOpenShift: personal.some(shift => shift.storeId === store.id) || shifts.some(shift => shift.storeId === store.id && !shift.sharedDrawer && shift.openedById === access.userId),
    }));
    return { stores, selectedStoreId: suggestedWebPosStore(stores, access.primaryStoreId) };
  }

  async startWebPosSession(launchToken: string, deviceId: string, storeId: string) {
    if (!/^POS-(?:WEB-)?[0-9a-f-]{36}$/i.test(deviceId)) throw new BadRequestException('Invalid POS device');
    const access = await this.webPosAccess(launchToken, true);
    if (!canAccessStore(access, storeId)) throw new ForbiddenException('Employee is not assigned to this store');
    const store = await this.db.store.findFirst({ where: { id: storeId, status: 'ACTIVE', deletedAt: null }, select: { code: true } });
    if (!store) throw new ForbiddenException('Store is not active');
    await this.preparePosLogin(access.userId, deviceId, store.code);
    const tokens = await this.issue(access.userId, deviceId);
    await this.db.auditLog.create({ data: { userId: access.userId, action: access.launchSource === 'PASSWORD' ? 'POS_PASSWORD_LOGIN' : 'POS_CABINET_LOGIN', entityType: 'User', entityId: access.userId, deviceId } });
    return tokens;
  }

  async passwordPosContext(login: string, password: string, deviceId: string) {
    const user = await this.db.user.findUnique({ where: { login } });
    if (!user?.active || user.deletedAt || !await verify(user.passwordHash, password)) throw new UnauthorizedException('Invalid credentials');
    const device = await this.db.posDevice.findUnique({ where: { deviceId } });
    if (device?.status === 'DISABLED') throw new ForbiddenException('Device is disabled');
    const access = await this.context(user.id);
    const { launchToken } = await this.createWebPosLaunch(access, 'PASSWORD');
    const context = await this.webPosContext(launchToken);
    const stores = device ? context.stores.filter(store => store.id === device.storeId) : context.stores;
    if (!stores.length) throw new ForbiddenException('Employee is not assigned to this store');
    // An unconfigured till must not guess a branch from another employee's shift.
    return { stores, selectedStoreId: stores.length === 1 ? stores[0]!.id : null, launchToken };
  }

  async posStore(code: string, deviceId?: string) {
    const store = await this.db.store.findFirst({ where: { code: code.trim().toUpperCase(), status: 'ACTIVE', deletedAt: null }, select: { id: true, name: true, code: true } });
    if (!store) throw new BadRequestException('Store connection code not found');
    if (deviceId) {
      const device = await this.db.posDevice.findUnique({ where: { deviceId } });
      if (device && device.storeId !== store.id) throw new ConflictException('Device is assigned to another store');
    }
    return store;
  }

  private async preparePosLogin(userId: string, deviceId?: string, storeCode?: string) {
    if (!deviceId?.startsWith('POS-')) return;
    const store = storeCode ? await this.posStore(storeCode) : null;
    const access = await this.context(userId, undefined, true);
    if (!access.permissions.includes('sales.create')) throw new ForbiddenException('POS sales permission required');
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await this.db.$transaction(async tx => {
          const device = await tx.posDevice.findUnique({ where: { deviceId } });
          if (device?.status === 'DISABLED') throw new ForbiddenException('Device is disabled');
          if (device && store && device.storeId !== store.id) throw new ConflictException('Device is assigned to another store');
          const storeId = device?.storeId ?? store?.id;
          if (!storeId) throw new BadRequestException('Store connection code required');
          if (!canAccessStore(access, storeId)) throw new ForbiddenException('Employee is not assigned to this store');
          if (!await tx.store.findFirst({ where: { id: storeId, status: 'ACTIVE', deletedAt: null }, select: { id: true } })) throw new ForbiddenException('Store is not active');
          if (!device) {
            await tx.posDevice.create({ data: { deviceId, storeId, appVersion: 'setup' } });
            await tx.auditLog.create({ data: { userId, action: 'POS_DEVICE_REGISTERED', entityType: 'PosDevice', entityId: deviceId, newValue: { storeId, source: 'STORE_CODE_LOGIN' } } });
          }
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
        return;
      } catch (caught) {
        if (caught instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2034'].includes(caught.code) && attempt < 2) continue;
        throw caught;
      }
    }
  }

  private async issue(userId: string, deviceId?: string) {
    const refreshToken = randomBytes(48).toString('base64url');
    await this.db.refreshToken.create({
      data: {
        userId,
        tokenHash: tokenHash(refreshToken),
        deviceId,
        expiresAt: new Date(Date.now() + refreshLifetimeMs),
      },
    });
    return {
      accessToken: await this.jwt.signAsync({ sub: userId, typ: 'access', ...(deviceId?.startsWith('POS-') ? { posDeviceId: deviceId } : {}) }, { expiresIn: '15m' }),
      refreshToken,
    };
  }

  async login(login: string, password: string, deviceId?: string, storeCode?: string) {
    const user = await this.db.user.findUnique({ where: { login } });
    if (!user?.active || !(await verify(user.passwordHash, password))) {
      throw new UnauthorizedException('Invalid credentials');
    }
    await this.preparePosLogin(user.id, deviceId, storeCode);
    const tokens = await this.issue(user.id, deviceId);
    await this.db.auditLog.create({ data: { userId: user.id, action: 'LOGIN', entityType: 'User', entityId: user.id, deviceId } });
    return tokens;
  }

  async loginWithPosCode(code: string, deviceId: string, ip: string, storeCode?: string) {
    const now = Date.now();
    const key = ip || 'unknown';
    const limit = this.scanAttempts.get(key);
    if (limit && limit.until > now && limit.count >= 30) throw new UnauthorizedException('Too many login attempts');
    if (!limit || limit.until <= now) this.scanAttempts.set(key, { count: 1, until: now + 15 * 60_000 });
    else limit.count += 1;
    if (!validPosCode(code)) throw new UnauthorizedException('Invalid scan code');
    const hashed = hashPosCode(code);
    const user = await this.db.user.findFirst({
      where: { OR: [{ posQrHash: hashed }, { posEanHash: hashed }] },
      include: { role: { include: { permissions: { include: { permission: true } } } } },
    });
    if (!user?.active || !user.role.permissions.some(item => item.permission.code === 'sales.create')) throw new UnauthorizedException('Invalid scan code');
    await this.preparePosLogin(user.id, deviceId, storeCode);
    const tokens = await this.issue(user.id, deviceId);
    await this.db.auditLog.create({ data: { userId: user.id, action: 'POS_SCAN_LOGIN', entityType: 'User', entityId: user.id, deviceId } });
    this.scanAttempts.delete(key);
    return { ...tokens, login: user.login };
  }

  async refresh(refreshToken: string, deviceId?: string) {
    const hashed = tokenHash(refreshToken);
    const existing = await this.db.refreshToken.findUnique({ where: { tokenHash: hashed }, include: { user: true } });
    if (!existing || existing.revokedAt || existing.expiresAt <= new Date() || !existing.user.active || existing.deviceId !== (deviceId ?? null)) {
      throw new UnauthorizedException('Invalid refresh token');
    }
    if (deviceId?.startsWith('POS-')) await this.context(existing.userId, deviceId);
    const replacement = randomBytes(48).toString('base64url');
    const result = await this.db.$transaction(async (tx) => {
      const revoked = await tx.refreshToken.updateMany({ where: { id: existing.id, revokedAt: null, expiresAt: { gt: new Date() } }, data: { revokedAt: new Date() } });
      if (revoked.count !== 1) throw new UnauthorizedException('Refresh token already used');
      await tx.refreshToken.create({ data: { userId: existing.userId, tokenHash: tokenHash(replacement), deviceId, expiresAt: new Date(Date.now() + refreshLifetimeMs) } });
      await tx.auditLog.create({ data: { userId: existing.userId, action: 'TOKEN_REFRESHED', entityType: 'RefreshToken', entityId: existing.id, deviceId } });
      return replacement;
    });
    return { accessToken: await this.jwt.signAsync({ sub: existing.userId, typ: 'access', ...(deviceId?.startsWith('POS-') ? { posDeviceId: deviceId } : {}) }, { expiresIn: '15m' }), refreshToken: result };
  }

  async logout(refreshToken: string) {
    const hashed = tokenHash(refreshToken);
    const token = await this.db.refreshToken.findUnique({ where: { tokenHash: hashed } });
    if (token && !token.revokedAt) {
      await this.db.$transaction([
        this.db.refreshToken.update({ where: { id: token.id }, data: { revokedAt: new Date() } }),
        this.db.auditLog.create({ data: { userId: token.userId, action: 'LOGOUT', entityType: 'RefreshToken', entityId: token.id, deviceId: token.deviceId } }),
      ]);
    }
    return { success: true };
  }

  async context(userId: string, posDeviceId?: string, preparingPosLogin = false): Promise<AccessContext & { login: string; name: string; role: string }> {
    const user = await this.db.user.findUnique({ where: { id: userId }, include: userInclude });
    if (!user?.active) throw new UnauthorizedException();
    const access = {
      userId: user.id,
      login: user.login,
      name: user.name,
      role: user.role.code,
      primaryStoreId: user.primaryStoreId,
      permissions: user.role.code === 'KOREA_POS_MANAGER' && !posDeviceId && !preparingPosLogin ? [] : user.role.permissions.map((item) => item.permission.code),
      allStores: user.allStores,
      storeIds: user.stores.map((item) => item.storeId),
    };
    if (!posDeviceId) return access;
    const device = await this.db.posDevice.findUnique({ where: { deviceId: posDeviceId }, include: { store: true } });
    if (!device || device.status !== 'ACTIVE' || device.store.deletedAt || device.store.status !== 'ACTIVE') throw new ForbiddenException('POS store connection is unavailable');
    if (!canAccessStore(access, device.storeId)) throw new ForbiddenException('Employee is not assigned to this store');
    return { ...access, allStores: false, storeIds: [device.storeId], primaryStoreId: device.storeId, posDeviceId };
  }

}
