import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, StockMovementType } from '@prisma/client';
import type { z } from 'zod';
import { DatabaseService } from '../database.service';
import { productSearchIds, productSearchJoin } from '../catalog/product-search';
import type { AccessContext } from '../auth/policy';
import { adjustmentSchema, movementListSchema, stockCountSchema, stockListSchema, writeOffDocumentSchema, writeOffSchema } from './stock.schemas';

type StockList = z.infer<typeof stockListSchema>;
type MovementList = z.infer<typeof movementListSchema>;
type Adjustment = z.infer<typeof adjustmentSchema>;
type WriteOff = z.infer<typeof writeOffSchema>;
type WriteOffDocument = z.infer<typeof writeOffDocumentSchema>;
type StockCount = z.infer<typeof stockCountSchema>;

const inbound = new Set<StockMovementType>(['PURCHASE', 'RETURN', 'TRANSFER_IN']);
const outbound = new Set<StockMovementType>(['SALE', 'TRANSFER_OUT', 'WRITE_OFF', 'SUPPLIER_RETURN']);

export function nextQuantity(previous: number, delta: number, type: StockMovementType): number {
  if (!Number.isInteger(previous) || !Number.isInteger(delta) || delta === 0) throw new BadRequestException('Invalid quantity change');
  if (inbound.has(type) && delta < 0 || outbound.has(type) && delta > 0) throw new BadRequestException('Movement direction does not match type');
  const next = previous + delta;
  if (next < -2_147_483_648 || next > 2_147_483_647) throw new BadRequestException('Stock quantity exceeds database range');
  return next;
}

export interface MovementInput {
  storeId: string;
  productId: string;
  type: StockMovementType;
  delta: number;
  sourceType: string;
  sourceId: string;
  actorId?: string;
  comment?: string;
}

interface StockRow {
  productId: string;
  name: string;
  sku: string;
  quantity: number;
  reservedQuantity: number;
  minStock: number;
  negative: boolean;
  low: boolean;
}

@Injectable()
export class StockService {
  constructor(private readonly db: DatabaseService) {}

  async stores(access: AccessContext) {
    return this.db.store.findMany({
      where: { deletedAt: null, status: 'ACTIVE', id: access.allStores ? undefined : { in: access.storeIds } },
      select: { id: true, name: true, code: true },
      orderBy: { name: 'asc' },
    });
  }

  private async requireStore(storeId: string) {
    const store = await this.db.store.findFirst({ where: { id: storeId, deletedAt: null } });
    if (!store) throw new NotFoundException('Store not found');
  }

  async list(storeId: string, query: StockList) {
    await this.requireStore(storeId);
    const conditions: Prisma.Sql[] = [Prisma.sql`p."deletedAt" IS NULL`];
    if (query.brandId) conditions.push(Prisma.sql`p."brandId" = ${query.brandId}::uuid`);
    if (query.categoryId) conditions.push(Prisma.sql`p."categoryId" = ${query.categoryId}::uuid`);
    const matches = await productSearchIds(this.db, query.search);
    if (matches !== null && !matches.length) conditions.push(Prisma.sql`FALSE`);
    if (query.filter === 'negative') conditions.push(Prisma.sql`COALESCE(s.quantity, 0) < 0`);
    if (query.filter === 'zero') conditions.push(Prisma.sql`COALESCE(s.quantity, 0) = 0`);
    if (query.filter === 'low') conditions.push(Prisma.sql`COALESCE(s.quantity, 0) <= COALESCE(ps."minStock", 0)`);
    const from = Prisma.sql`FROM "Product" p LEFT JOIN "Stock" s ON s."productId" = p.id AND s."storeId" = ${storeId}::uuid LEFT JOIN "StoreProductSettings" ps ON ps."productId" = p.id AND ps."storeId" = ${storeId}::uuid ${productSearchJoin(matches)}`;
    const where = Prisma.sql`WHERE ${Prisma.join(conditions, ' AND ')}`;
    const [items, counts] = await this.db.$transaction([
      this.db.$queryRaw<StockRow[]>`SELECT p.id AS "productId", p.name, p.sku, COALESCE(s.quantity, 0) AS quantity, COALESCE(s."reservedQuantity", 0) AS "reservedQuantity", COALESCE(ps."minStock", 0) AS "minStock", COALESCE(s.quantity, 0) < 0 AS negative, COALESCE(s.quantity, 0) <= COALESCE(ps."minStock", 0) AS low ${from} ${where} ORDER BY ${matches?.length ? Prisma.sql`search_match.position,` : Prisma.empty} p.name, p.id LIMIT ${query.limit} OFFSET ${(query.page - 1) * query.limit}`,
      this.db.$queryRaw<Array<{ count: bigint }>>`SELECT COUNT(*) AS count ${from} ${where}`,
    ]);
    return { items, total: Number(counts[0]?.count ?? 0), page: query.page, limit: query.limit };
  }

  async movements(storeId: string, query: MovementList) {
    await this.requireStore(storeId);
    const where: Prisma.StockMovementWhereInput = { storeId, productId: query.productId, type: query.type };
    const [items, total] = await this.db.$transaction([
      this.db.stockMovement.findMany({ where, include: { product: { select: { name: true, sku: true } } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (query.page - 1) * query.limit, take: query.limit }),
      this.db.stockMovement.count({ where }),
    ]);
    return { items, total, page: query.page, limit: query.limit };
  }

  async adjust(storeId: string, input: Adjustment, actorId: string) {
    return this.applyMovement({ storeId, productId: input.productId, type: input.type, delta: input.delta, sourceType: 'MANUAL_ADJUSTMENT', sourceId: randomUUID(), actorId, comment: input.comment });
  }

  /** Sets the counted quantity of one product in one store; a replay with the same operation id changes nothing. */
  async setCount(storeId: string, input: StockCount, actorId: string) {
    await this.requireStore(storeId);
    const product = await this.db.product.findFirst({ where: { id: input.productId, deletedAt: null }, select: { id: true } });
    if (!product) throw new NotFoundException('Product not found');
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await this.db.$transaction(async tx => {
          const replay = await tx.stockMovement.findFirst({ where: { sourceType: 'MANUAL_ADJUSTMENT', sourceId: input.operationId } });
          if (replay) {
            if (replay.storeId !== storeId || replay.productId !== input.productId || replay.newQuantity !== input.quantity) throw new ConflictException('Movement source already used with different details');
            return { quantity: replay.newQuantity, changed: true };
          }
          const stock = await tx.stock.findUnique({ where: { storeId_productId: { storeId, productId: input.productId } } });
          const current = stock?.quantity ?? 0;
          if (current !== input.expectedQuantity) throw new ConflictException(`Остаток уже изменился: сейчас ${current} шт. Обновите страницу и проверьте ещё раз.`);
          if (input.quantity === current) return { quantity: current, changed: false };
          const movement = await this.applyMovementInTransaction(tx, { storeId, productId: input.productId, type: 'INVENTORY', delta: input.quantity - current, sourceType: 'MANUAL_ADJUSTMENT', sourceId: input.operationId, actorId, comment: input.comment });
          return { quantity: movement.newQuantity, changed: true };
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === 'P2034' || error.code === 'P2002') && attempt < 2) continue;
        throw error;
      }
    }
    throw new ConflictException('Could not update stock');
  }

  async writeOff(storeId: string, input: WriteOff, actorId: string) {
    return this.applyMovement({ storeId, productId: input.productId, type: 'WRITE_OFF', delta: -input.quantity, sourceType: 'MANUAL_WRITE_OFF', sourceId: input.operationId, actorId, comment: input.comment });
  }

  /**
   * Several lines written off as one document (CloudShop "Списание"): every line shares the operation id as its source,
   * all lines succeed or none do, and a replay with the same lines returns the stored movements.
   */
  async writeOffDocument(storeId: string, input: WriteOffDocument, actorId: string) {
    return this.lineDocument(storeId, input, actorId, 'WRITE_OFF');
  }

  /** CloudShop "Оприходование": stock found or received without a purchase, several lines as one document. */
  async receiveDocument(storeId: string, input: WriteOffDocument, actorId: string) {
    return this.lineDocument(storeId, input, actorId, 'RECEIVE');
  }

  private async lineDocument(storeId: string, input: WriteOffDocument, actorId: string, kind: 'WRITE_OFF' | 'RECEIVE') {
    const sourceType = kind === 'WRITE_OFF' ? 'MANUAL_WRITE_OFF' : 'MANUAL_RECEIVE';
    const type: StockMovementType = kind === 'WRITE_OFF' ? 'WRITE_OFF' : 'CORRECTION';
    const sign = kind === 'WRITE_OFF' ? -1 : 1;
    await this.requireStore(storeId);
    const lines = [...input.items.reduce((map, item) => map.set(item.productId, (map.get(item.productId) ?? 0) + item.quantity), new Map<string, number>())];
    const products = await this.db.product.findMany({ where: { id: { in: lines.map(([productId]) => productId) }, deletedAt: null }, select: { id: true } });
    if (products.length !== lines.length) throw new NotFoundException('Product not found');
    const run = (tx: Prisma.TransactionClient) => (async () => {
      const existing = await tx.stockMovement.findMany({ where: { sourceType, sourceId: input.operationId } });
      if (existing.length) {
        const same = existing.length === lines.length && existing.every(movement => movement.storeId === storeId && movement.comment === input.comment && lines.some(([productId, quantity]) => productId === movement.productId && sign * quantity === movement.quantity));
        if (!same) throw new ConflictException('Movement source already used with different details');
        return existing;
      }
      const movements = [];
      for (const [productId, quantity] of lines) {
        let stock = await tx.stock.findUnique({ where: { storeId_productId: { storeId, productId } } });
        if (!stock) stock = await tx.stock.create({ data: { storeId, productId } });
        if (kind === 'WRITE_OFF' && quantity > stock.quantity - stock.reservedQuantity) throw new ConflictException('Insufficient available stock for write-off');
        const next = nextQuantity(stock.quantity, sign * quantity, type);
        await tx.stock.update({ where: { storeId_productId: { storeId, productId } }, data: { quantity: next } });
        const movement = await tx.stockMovement.create({ data: { storeId, productId, type, sourceType, sourceId: input.operationId, quantity: sign * quantity, previousQuantity: stock.quantity, newQuantity: next, employeeId: actorId, comment: input.comment } });
        await tx.auditLog.create({ data: { userId: actorId, action: 'STOCK_CHANGED', entityType: 'Stock', entityId: `${storeId}:${productId}`, oldValue: { quantity: stock.quantity }, newValue: { quantity: next, movementId: movement.id, sourceType, sourceId: input.operationId } } });
        movements.push(movement);
      }
      return movements;
    })();
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await this.db.$transaction(run, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === 'P2034' || error.code === 'P2002') && attempt < 2) continue;
        throw error;
      }
    }
    throw new ConflictException('Could not update stock');
  }

  async applyMovement(input: MovementInput) {
    if (!input.sourceType || !input.sourceId) throw new BadRequestException('Movement source is required');
    nextQuantity(0, input.delta, input.type);
    await this.requireStore(input.storeId);
    const product = await this.db.product.findFirst({ where: { id: input.productId, deletedAt: null } });
    if (!product) throw new NotFoundException('Product not found');
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await this.db.$transaction((tx) => this.applyMovementInTransaction(tx, input), { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === 'P2034' || error.code === 'P2002') && attempt < 2) continue;
        throw error;
      }
    }
    throw new ConflictException('Could not update stock');
  }

  async applyMovementInTransaction(tx: Prisma.TransactionClient, input: MovementInput) {
    if (!input.sourceType || !input.sourceId) throw new BadRequestException('Movement source is required');
    const source = { storeId: input.storeId, productId: input.productId, type: input.type, sourceType: input.sourceType, sourceId: input.sourceId };
    const manualWriteOff = input.type === 'WRITE_OFF' && input.sourceType === 'MANUAL_WRITE_OFF';
    const existing = await tx.stockMovement.findFirst({ where: manualWriteOff ? { sourceType: input.sourceType, sourceId: input.sourceId } : source });
    if (existing) {
      if (existing.quantity !== input.delta || manualWriteOff && (existing.storeId !== input.storeId || existing.productId !== input.productId || existing.comment !== input.comment)) throw new ConflictException('Movement source already used with different details');
      return existing;
    }
    let stock = await tx.stock.findUnique({ where: { storeId_productId: { storeId: input.storeId, productId: input.productId } } });
    if (!stock) stock = await tx.stock.create({ data: { storeId: input.storeId, productId: input.productId } });
    if (input.type === 'WRITE_OFF' && -input.delta > stock.quantity - stock.reservedQuantity) throw new ConflictException('Insufficient available stock for write-off');
    const quantity = nextQuantity(stock.quantity, input.delta, input.type);
    await tx.stock.update({ where: { storeId_productId: { storeId: input.storeId, productId: input.productId } }, data: { quantity } });
    const movement = await tx.stockMovement.create({ data: { ...source, quantity: input.delta, previousQuantity: stock.quantity, newQuantity: quantity, employeeId: input.actorId, comment: input.comment } });
    await tx.auditLog.create({ data: { userId: input.actorId, action: 'STOCK_CHANGED', entityType: 'Stock', entityId: `${input.storeId}:${input.productId}`, oldValue: { quantity: stock.quantity }, newValue: { quantity, movementId: movement.id, sourceType: input.sourceType, sourceId: input.sourceId } } });
    return movement;
  }
}
