import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { hash } from 'argon2';
import type { z } from 'zod';
import { DatabaseService } from '../database.service';
import type { AccessContext } from '../auth/policy';
import { hashPosCode, newPosCodes } from '../auth/pos-code';
import { openPosCodes, sealPosCodes } from '../auth/pos-code-vault';
import { employeeDirectoryWhere, isBootstrapAccount } from './directory-visibility';
import { employeeActivitySchema, employeeCreateSchema, employeeListSchema, employeePatchSchema, roleCreateSchema, rolePatchSchema } from './employees.schemas';

const userPublic = { id: true, name: true, login: true, active: true, deletedAt: true, allStores: true, primaryStoreId: true, rewardPercent: true, createdAt: true, roleId: true, role: { select: { id: true, code: true, name: true, permissions: { select: { permission: { select: { code: true } } } } } }, stores: { select: { storeId: true } } } as const;
const rolePublic = { id: true, code: true, name: true, system: true, deletedAt: true, permissions: { select: { permission: { select: { code: true } } } } } as const;
const unique = (values: string[]) => [...new Set(values)];
const isDuplicate = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
const posCodeFields = { posQrHash: true, posEanHash: true, posCodesEncrypted: true } as const;

function readStoredPosCodes(id: string, stored: Prisma.UserGetPayload<{ select: typeof posCodeFields }>) {
  const codes = stored.posCodesEncrypted ? openPosCodes(id, stored.posCodesEncrypted) : null;
  if (!codes || hashPosCode(codes.qrCode) !== stored.posQrHash || hashPosCode(codes.ean13) !== stored.posEanHash) return null;
  return codes;
}

@Injectable()
export class EmployeesService {
  constructor(private readonly db: DatabaseService) {}

  async list(actor: AccessContext, query: z.infer<typeof employeeListSchema>) {
    const where: Prisma.UserWhereInput = {
      ...employeeDirectoryWhere(),
      ...(actor.allStores ? {} : { allStores: false, stores: { some: { storeId: { in: actor.storeIds } } } }),
      ...(query.search ? { OR: [{ name: { contains: query.search, mode: 'insensitive' } }, { login: { contains: query.search, mode: 'insensitive' } }] } : {}),
    };
    const [items, total] = await this.db.$transaction([this.db.user.findMany({ where, select: userPublic, orderBy: { createdAt: 'desc' }, skip: (query.page - 1) * query.limit, take: query.limit }), this.db.user.count({ where })]);
    return { items, total, page: query.page, limit: query.limit };
  }

  async roles() { return this.db.role.findMany({ where: { deletedAt: null }, select: rolePublic, orderBy: { name: 'asc' } }); }
  async permissions() { return this.db.permission.findMany({ select: { code: true }, orderBy: { code: 'asc' } }); }

  async rewards(id: string, actor: AccessContext) {
    if (id !== actor.userId && !actor.permissions.includes('employees.view')) throw new ForbiddenException();
    const employee = await this.db.user.findUnique({ where: { id }, select: { id: true, name: true, login: true, rewardBalanceMinor: true, allStores: true, stores: { select: { storeId: true } } } });
    if (!employee || id !== actor.userId && isBootstrapAccount(employee.login)) throw new NotFoundException('Employee not found');
    if (id !== actor.userId && !actor.allStores && (employee.allStores || !employee.stores.length || employee.stores.some(item => !actor.storeIds.includes(item.storeId)))) throw new ForbiddenException();
    const [sales, returns, transactions, payouts] = await Promise.all([
      this.db.sale.aggregate({ where: { employeeId: id }, _count: { id: true }, _sum: { totalMinor: true } }),
      this.db.saleReturn.aggregate({ where: { sale: { employeeId: id } }, _count: { id: true }, _sum: { amountMinor: true } }),
      this.db.employeeRewardTransaction.findMany({ where: { employeeId: id }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 100, select: { id: true, saleId: true, deltaMinor: true, balanceAfterMinor: true, reason: true, createdAt: true } }),
      this.db.employeeRewardPayout.findMany({ where: { employeeId: id }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 100 }),
    ]);
    const history = [...transactions, ...payouts.map(payout => ({ id: payout.id, saleId: null, deltaMinor: payout.amountMinor.neg(), balanceAfterMinor: payout.balanceAfterMinor, reason: `Выплата при закрытии смены ${payout.cashShiftId}`, createdAt: payout.createdAt }))].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id)).slice(0, 100);
    return { employeeId: id, employeeName: employee.name, balanceMinor: employee.rewardBalanceMinor, saleCount: sales._count.id, returnCount: returns._count.id, salesTotalMinor: (sales._sum.totalMinor ?? new Prisma.Decimal(0)).minus(returns._sum.amountMinor ?? 0), transactions: history };
  }

  async activity(id: string, actor: AccessContext, query: z.infer<typeof employeeActivitySchema>) {
    const employee = await this.db.user.findUnique({ where: { id }, select: { id: true, login: true, allStores: true, stores: { select: { storeId: true } } } });
    if (!employee || id !== actor.userId && isBootstrapAccount(employee.login)) throw new NotFoundException('Employee not found');
    if (!actor.allStores && (employee.allStores || !employee.stores.length || employee.stores.some(item => !actor.storeIds.includes(item.storeId)))) throw new ForbiddenException();
    const where: Prisma.AuditLogWhereInput = { OR: [{ userId: id }, { entityType: 'User', entityId: id }] };
    const [items, total] = await this.db.$transaction([
      this.db.auditLog.findMany({ where, select: { id: true, action: true, entityType: true, entityId: true, createdAt: true, ip: true, deviceId: true, user: { select: { id: true, name: true, login: true } } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (query.page - 1) * query.limit, take: query.limit }),
      this.db.auditLog.count({ where }),
    ]);
    return { items, total, page: query.page, limit: query.limit };
  }

  private async posCodeTarget(id: string, actor: AccessContext) {
    const employee = await this.db.user.findUnique({ where: { id }, select: { id: true, name: true, login: true, active: true, deletedAt: true, allStores: true, stores: { select: { storeId: true } }, role: { select: { permissions: { select: { permission: { select: { code: true } } } } } } } });
    if (!employee || employee.deletedAt || id !== actor.userId && isBootstrapAccount(employee.login)) throw new NotFoundException('Employee not found');
    if (!actor.allStores && (employee.allStores || !employee.stores.length || employee.stores.some(item => !actor.storeIds.includes(item.storeId)))) throw new ForbiddenException();
    if (employee.role.permissions.some(item => !actor.permissions.includes(item.permission.code))) throw new ForbiddenException('Employee has permissions outside your role');
    return employee;
  }

  async issuePosCodes(id: string, actor: AccessContext, replaceExisting = false) {
    const employee = await this.posCodeTarget(id, actor);
    if (!employee.active || !employee.role.permissions.some(item => item.permission.code === 'sales.create')) throw new BadRequestException('Employee must be active and allowed to sell');
    const codes = await this.db.$transaction(async tx => {
      const stored = await tx.user.findUniqueOrThrow({ where: { id }, select: posCodeFields });
      const hasCodes = Boolean(stored.posQrHash || stored.posEanHash);
      if (hasCodes && !replaceExisting) {
        const existing = readStoredPosCodes(id, stored);
        if (!existing) throw new ConflictException('Сотруднику уже выдан бейдж. Для замены действующего кода подтвердите перевыпуск.');
        return existing;
      }
      const issued = newPosCodes();
      const updated = await tx.user.updateMany({
        where: { id, active: true, deletedAt: null, ...stored },
        data: { posQrHash: hashPosCode(issued.qrCode), posEanHash: hashPosCode(issued.ean13), posCodesEncrypted: sealPosCodes(id, issued) },
      });
      if (!updated.count) throw new ConflictException('Бейдж уже изменился. Откройте карточку сотрудника снова.');
      if (hasCodes) await tx.refreshToken.updateMany({ where: { userId: id, deviceId: { not: null }, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.auditLog.create({ data: { userId: actor.userId, action: 'POS_CODES_ISSUED', entityType: 'User', entityId: id } });
      return issued;
    });
    return { employeeName: employee.name, ...codes };
  }

  async getPosCodes(id: string, actor: AccessContext) {
    const employee = await this.posCodeTarget(id, actor);
    if (!employee.active || !employee.role.permissions.some(item => item.permission.code === 'sales.create')) throw new BadRequestException('Employee must be active and allowed to sell');
    const stored = await this.db.user.findUniqueOrThrow({ where: { id }, select: posCodeFields });
    const codes = readStoredPosCodes(id, stored);
    if (!codes) return { available: false as const, hasCodes: Boolean(stored.posQrHash || stored.posEanHash) };
    return { available: true as const, employeeName: employee.name, ...codes };
  }

  async revokePosCodes(id: string, actor: AccessContext) {
    await this.posCodeTarget(id, actor);
    await this.db.$transaction(async tx => {
      await tx.user.update({ where: { id }, data: { posQrHash: null, posEanHash: null, posCodesEncrypted: null } });
      await tx.refreshToken.updateMany({ where: { userId: id, deviceId: { not: null }, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.auditLog.create({ data: { userId: actor.userId, action: 'POS_CODES_REVOKED', entityType: 'User', entityId: id } });
    });
    return { success: true };
  }

  private async allowedRole(roleId: string, actor: AccessContext) {
    const role = await this.db.role.findUnique({ where: { id: roleId }, select: rolePublic });
    if (!role || role.deletedAt) throw new NotFoundException('Role not found');
    if (role.code === 'SUPERUSER' && actor.role !== 'SUPERUSER') throw new ForbiddenException('Only a superuser can assign this role');
    if (role.permissions.some(item => !actor.permissions.includes(item.permission.code))) throw new ForbiddenException('Role grants permissions you do not have');
    return role;
  }

  private async allowedScope(allStores: boolean, storeIds: string[], actor: AccessContext) {
    const uniqueIds = unique(storeIds);
    if (allStores && !actor.allStores) throw new ForbiddenException('All-store access is unavailable');
    if (!allStores && !uniqueIds.length) throw new BadRequestException('Select at least one store');
    if (!actor.allStores && uniqueIds.some(id => !actor.storeIds.includes(id))) throw new ForbiddenException('Store is outside your access');
    if (uniqueIds.length) {
      const count = await this.db.store.count({ where: { id: { in: uniqueIds }, deletedAt: null } });
      if (count !== uniqueIds.length) throw new BadRequestException('Unknown store');
    }
    return allStores ? [] : uniqueIds;
  }

  private async allowedPrimaryStore(primaryStoreId: string | null | undefined, allStores: boolean, storeIds: string[], actor: AccessContext) {
    const chosen = primaryStoreId === undefined ? (storeIds.length === 1 ? storeIds[0]! : null) : primaryStoreId;
    if (!chosen) return null;
    if (!allStores && !storeIds.includes(chosen)) throw new BadRequestException('Primary store must be assigned to the employee');
    if (!actor.allStores && !actor.storeIds.includes(chosen)) throw new ForbiddenException('Primary store is outside your access');
    if (!await this.db.store.findFirst({ where: { id: chosen, deletedAt: null, status: 'ACTIVE' }, select: { id: true } })) throw new BadRequestException('Primary store is unavailable');
    return chosen;
  }

  async create(input: z.infer<typeof employeeCreateSchema>, actor: AccessContext) {
    const role = await this.allowedRole(input.roleId, actor);
    const storeIds = await this.allowedScope(input.allStores, input.storeIds, actor);
    const primaryStoreId = await this.allowedPrimaryStore(input.primaryStoreId, input.allStores, storeIds, actor);
    const passwordHash = await hash(input.password);
    const pinHash = input.pin ? await hash(input.pin) : null;
    try {
      const id = await this.db.$transaction(async tx => {
        const employee = await tx.user.create({ data: { name: input.name, login: input.login, passwordHash, pinHash, roleId: input.roleId, allStores: input.allStores, primaryStoreId, rewardPercent: input.rewardPercent ?? (role.code === 'MANAGER' ? '3' : '0') } });
        if (storeIds.length) await tx.userStore.createMany({ data: storeIds.map(storeId => ({ userId: employee.id, storeId })) });
        await tx.auditLog.create({ data: { userId: actor.userId, action: 'EMPLOYEE_CREATED', entityType: 'User', entityId: employee.id, newValue: { login: input.login, roleId: input.roleId, allStores: input.allStores, storeIds, primaryStoreId, rewardPercent: input.rewardPercent ?? (role.code === 'MANAGER' ? '3' : '0') } } });
        return employee.id;
      });
      return this.db.user.findUniqueOrThrow({ where: { id }, select: userPublic });
    } catch (error) { if (isDuplicate(error)) throw new ConflictException('Login already exists'); throw error; }
  }

  async update(id: string, input: z.infer<typeof employeePatchSchema>, actor: AccessContext) {
    if (id === actor.userId) throw new ConflictException('Edit your own account through profile settings');
    const current = await this.db.user.findUnique({ where: { id }, select: userPublic });
    if (!current || current.deletedAt || isBootstrapAccount(current.login)) throw new NotFoundException('Employee not found');
    if (!actor.allStores && (current.allStores || current.stores.some(item => !actor.storeIds.includes(item.storeId)))) throw new ForbiddenException();
    await this.allowedRole(current.roleId, actor);
    const roleId = input.roleId ?? current.roleId;
    await this.allowedRole(roleId, actor);
    if (current.role.code === 'SUPERUSER' && (roleId !== current.roleId || input.active === false)) {
      const count = await this.db.user.count({ where: { roleId: current.roleId, active: true, deletedAt: null } });
      if (count <= 1) throw new ConflictException('Нельзя отключить последнего суперпользователя');
    }
    const allStores = input.allStores ?? current.allStores;
    const storeIds = await this.allowedScope(allStores, input.storeIds ?? current.stores.map(item => item.storeId), actor);
    const requestedPrimary = input.primaryStoreId !== undefined ? input.primaryStoreId : current.primaryStoreId && (allStores || storeIds.includes(current.primaryStoreId)) ? current.primaryStoreId : undefined;
    const primaryStoreId = await this.allowedPrimaryStore(requestedPrimary, allStores, storeIds, actor);
    const passwordHash = input.password ? await hash(input.password) : undefined;
    const pinHash = input.pin === null ? null : input.pin ? await hash(input.pin) : undefined;
    try {
      await this.db.$transaction(async tx => {
        await tx.user.update({ where: { id }, data: { name: input.name, login: input.login, active: input.active, roleId, allStores, primaryStoreId, passwordHash, pinHash, rewardPercent: input.rewardPercent } });
        if (input.storeIds !== undefined || input.allStores !== undefined) {
          await tx.userStore.deleteMany({ where: { userId: id } });
          if (storeIds.length) await tx.userStore.createMany({ data: storeIds.map(storeId => ({ userId: id, storeId })) });
        }
        if (input.active === false || input.password) await tx.refreshToken.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
        await tx.auditLog.create({ data: { userId: actor.userId, action: 'EMPLOYEE_UPDATED', entityType: 'User', entityId: id, oldValue: { roleId: current.roleId, allStores: current.allStores, primaryStoreId: current.primaryStoreId, active: current.active, rewardPercent: current.rewardPercent?.toString() }, newValue: { roleId, allStores, primaryStoreId, active: input.active, name: input.name, login: input.login, passwordChanged: Boolean(input.password), pinChanged: input.pin !== undefined, rewardPercent: input.rewardPercent } } });
      });
      return this.db.user.findUniqueOrThrow({ where: { id }, select: userPublic });
    } catch (error) { if (isDuplicate(error)) throw new ConflictException('Login already exists'); throw error; }
  }

  async removeEmployee(id: string, actor: AccessContext) {
    if (id === actor.userId) throw new ConflictException('Вы не можете удалить свою учётную запись');
    const current = await this.db.user.findUnique({ where: { id }, select: userPublic });
    if (!current || current.deletedAt || isBootstrapAccount(current.login)) throw new NotFoundException('Сотрудник не найден');
    if (!actor.allStores && (current.allStores || current.stores.some(item => !actor.storeIds.includes(item.storeId)))) throw new ForbiddenException();
    await this.allowedRole(current.roleId, actor);
    await this.db.$transaction(async tx => {
      if (current.active && (current.role.code === 'OWNER' || current.role.code === 'SUPERUSER')) {
        const owners = await tx.user.count({ where: { active: true, deletedAt: null, roleId: current.roleId } });
        if (owners <= 1) throw new ConflictException('Нельзя удалить последнего владельца или суперпользователя');
      }
      const removed = await tx.user.updateMany({ where: { id, deletedAt: null }, data: { active: false, deletedAt: new Date(), login: `deleted_${id.replace(/-/g, '')}`, pinHash: null, posQrHash: null, posEanHash: null, posCodesEncrypted: null } });
      if (removed.count !== 1) throw new NotFoundException('Сотрудник не найден');
      await tx.refreshToken.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.auditLog.create({ data: { userId: actor.userId, action: 'EMPLOYEE_DELETED', entityType: 'User', entityId: id, oldValue: { login: current.login, roleId: current.roleId, allStores: current.allStores, storeIds: current.stores.map(item => item.storeId) } } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return { success: true };
  }

  private async checkedPermissions(codes: string[], actor: AccessContext) {
    const uniqueCodes = unique(codes);
    if (uniqueCodes.some(code => !actor.permissions.includes(code))) throw new ForbiddenException('Cannot grant permissions you do not have');
    if (await this.db.permission.count({ where: { code: { in: uniqueCodes } } }) !== uniqueCodes.length) throw new BadRequestException('Unknown permission');
    return uniqueCodes;
  }

  async createRole(input: z.infer<typeof roleCreateSchema>, actor: AccessContext) {
    const codes = await this.checkedPermissions(input.permissions, actor);
    try {
      const role = await this.db.$transaction(async tx => {
        const permissions = await tx.permission.findMany({ where: { code: { in: codes } }, select: { id: true } });
        const created = await tx.role.create({ data: { code: input.code, name: input.name, system: false, permissions: { create: permissions.map(permission => ({ permissionId: permission.id })) } } });
        await tx.auditLog.create({ data: { userId: actor.userId, action: 'ROLE_CREATED', entityType: 'Role', entityId: created.id, newValue: { code: input.code, permissions: codes } } });
        return created;
      });
      return this.db.role.findUniqueOrThrow({ where: { id: role.id }, select: rolePublic });
    } catch (error) { if (isDuplicate(error)) throw new ConflictException('Role code already exists'); throw error; }
  }

  async updateRole(id: string, input: z.infer<typeof rolePatchSchema>, actor: AccessContext) {
    const current = await this.db.role.findUnique({ where: { id }, select: rolePublic });
    if (!current || current.deletedAt) throw new NotFoundException('Role not found');
    if (current.code === 'SUPERUSER') throw new ConflictException('Роль суперпользователя менять нельзя');
    if (current.permissions.some(item => !actor.permissions.includes(item.permission.code))) throw new ForbiddenException();
    const codes = input.permissions ? await this.checkedPermissions(input.permissions, actor) : undefined;
    if (codes && !codes.includes('settings.edit') && (await this.db.user.findUnique({ where: { id: actor.userId }, select: { roleId: true } }))?.roleId === id) throw new ConflictException('You cannot remove your own role management right');
    await this.db.$transaction(async tx => {
      await tx.role.update({ where: { id }, data: { name: input.name, ...(codes ? { permissionsCustomizedAt: new Date() } : {}) } });
      if (codes) {
        const permissions = await tx.permission.findMany({ where: { code: { in: codes } }, select: { id: true } });
        await tx.rolePermission.deleteMany({ where: { roleId: id } });
        if (permissions.length) await tx.rolePermission.createMany({ data: permissions.map(permission => ({ roleId: id, permissionId: permission.id })) });
      }
      await tx.auditLog.create({ data: { userId: actor.userId, action: 'ROLE_UPDATED', entityType: 'Role', entityId: id, oldValue: { name: current.name, permissions: current.permissions.map(item => item.permission.code) }, newValue: { name: input.name ?? current.name, permissions: codes ?? current.permissions.map(item => item.permission.code) } } });
    });
    return this.db.role.findUniqueOrThrow({ where: { id }, select: rolePublic });
  }

  async removeRole(id: string, actor: AccessContext) {
    const current = await this.db.role.findUnique({ where: { id }, select: rolePublic });
    if (!current || current.deletedAt) throw new NotFoundException('Роль не найдена');
    if (current.system) throw new ConflictException('Системную роль удалить нельзя');
    if (current.permissions.some(item => !actor.permissions.includes(item.permission.code))) throw new ForbiddenException();
    await this.db.$transaction(async tx => {
      const assigned = await tx.user.count({ where: { roleId: id, deletedAt: null } });
      if (assigned) throw new ConflictException('Сначала назначьте сотрудникам другую роль');
      const removed = await tx.role.updateMany({ where: { id, deletedAt: null }, data: { deletedAt: new Date(), code: `DELETED_${id.replace(/-/g, '')}` } });
      if (removed.count !== 1) throw new NotFoundException('Роль не найдена');
      await tx.auditLog.create({ data: { userId: actor.userId, action: 'ROLE_DELETED', entityType: 'Role', entityId: id, oldValue: { code: current.code, name: current.name } } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return { success: true };
  }
}
