import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { McpChange, Prisma } from '@prisma/client';
import { PrismaService } from '../../../shared/database/prisma.service';
import { MODULES, migrateDraft } from '../../self-itr/domain/itr-domain';
import { SelfItrService } from '../../self-itr/self-itr.service';
import {
  integer,
  keys,
  object,
  Obj,
  text,
} from '../presentation/dto/mcp-contract';
import { McpOAuthService } from './mcp-oauth.service';

type Tx = Prisma.TransactionClient;
const PROFILE = ['name', 'address', 'city', 'state', 'pincode'];
const APPLICATION = [
  'fullName',
  'email',
  'phone',
  'address',
  'city',
  'state',
  'pincode',
  'notes',
];
const EDITABLE = [
  'draft',
  'in_cart',
  'payment_pending',
  'update_required',
  'revision_requested',
];
const labels: Record<string, string> = {
  fullName: 'Full name',
  name: 'Name',
  email: 'Contact email',
  phone: 'Contact phone',
  address: 'Address',
  city: 'City',
  state: 'State',
  pincode: 'PIN code',
  notes: 'Application notes',
};

@Injectable()
export class McpAccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly oauth: McpOAuthService,
    private readonly itr: SelfItrService,
  ) {}

  private summary(
    row: {
      id: string | number;
      status: string;
      version?: number;
      updatedAt?: Date;
    },
    kind: string,
  ) {
    return {
      id: String(row.id),
      kind,
      status: row.status,
      version:
        row.version !== undefined
          ? String(row.version)
          : row.updatedAt!.toISOString(),
    };
  }
  private async resource(db: Tx, ownerId: number, kind: string, id: string) {
    if (kind === 'profile') return this.oauth.customer(ownerId, db);
    if (kind === 'self_itr') {
      if (!/^[0-9a-f-]{36}$/i.test(id))
        throw new BadRequestException('Invalid return');
      const row = await db.selfItrCase.findFirst({ where: { id, ownerId } });
      if (!row) throw new NotFoundException();
      return row;
    }
    if (kind !== 'application' || !/^[1-9][0-9]{0,9}$/.test(id))
      throw new BadRequestException('Invalid application');
    const row = await db.userService.findFirst({
      where: { id: Number(id), userId: ownerId },
    });
    if (!row) throw new NotFoundException();
    return row;
  }
  private async current(
    db: Tx,
    ownerId: number,
    kind: string,
    id: string,
    version: string,
  ) {
    const row = await this.resource(db, ownerId, kind, id);
    const actual =
      'version' in row ? String(row.version) : row.updatedAt.toISOString();
    if (version !== actual)
      throw new ConflictException('The record changed. Create a new proposal.');
    if (kind === 'self_itr' && 'status' in row && row.status === 'filed')
      throw new ConflictException('Filed returns cannot be changed');
    if (
      kind === 'application' &&
      'status' in row &&
      !EDITABLE.includes(row.status)
    )
      throw new ConflictException('This application is locked for editing');
    return row;
  }

  async internal(operation: string, token: string, p: Obj) {
    if (operation === 'introspect') return this.oauth.introspect(token);
    const auth = await this.oauth.identity(
      token,
      operation === 'propose' ? 'filings:propose' : 'filings:read',
    );
    if (operation === 'list') {
      keys(p, ['offset', 'limit']);
      const offset = integer(p.offset ?? 0),
        limit = integer(p.limit ?? 20, 1, 50);
      const count = await this.prisma.selfItrCase.count({
        where: { ownerId: auth.ownerId },
      });
      const returns =
        offset < count
          ? await this.prisma.selfItrCase.findMany({
              where: { ownerId: auth.ownerId },
              select: { id: true, status: true, version: true },
              orderBy: { id: 'asc' },
              skip: offset,
              take: limit,
            })
          : [];
      const applications =
        returns.length < limit
          ? await this.prisma.userService.findMany({
              where: { userId: auth.ownerId },
              select: { id: true, status: true, updatedAt: true },
              orderBy: { id: 'asc' },
              skip: Math.max(0, offset - count),
              take: limit - returns.length,
            })
          : [];
      const total =
        count +
        (await this.prisma.userService.count({
          where: { userId: auth.ownerId },
        }));
      const user = await this.oauth.customer(auth.ownerId);
      return {
        items: [
          ...returns.map((r) => this.summary(r, 'self_itr')),
          ...applications.map((r) => this.summary(r, 'application')),
        ],
        next_offset: offset + limit < total ? offset + limit : null,
        profile_version: user.updatedAt.toISOString(),
      };
    }
    if (operation === 'status' || operation === 'missing') {
      keys(p, ['kind', 'id']);
      const kind = text(p.kind),
        id = text(p.id);
      if (!['self_itr', 'application'].includes(kind))
        throw new BadRequestException('Invalid case type');
      const row = await this.resource(this.prisma, auth.ownerId, kind, id);
      if (!('status' in row)) throw new BadRequestException();
      const summary = this.summary(row, kind);
      if (operation === 'status') return summary;
      let fields: string[];
      if ('version' in row) {
        const result = await this.itr.validate(auth.ownerId, id, row.version);
        fields = [
          ...new Set(
            result.issues
              .filter((i) => i.severity === 'error')
              .map((i) => {
                const parts = i.fieldPath.split('.');
                const module = MODULES.find((m) => parts.includes(m.id));
                const field = module?.fields.find((f) => parts.includes(f.key));
                return field
                  ? `${module!.title}: ${field.label}`
                  : (module?.title ?? 'Return information requires review');
              }),
          ),
        ].slice(0, 100);
      } else {
        const data = object(
          'formData' in row && row.formData ? row.formData : {},
        );
        fields = APPLICATION.filter((k) => k !== 'notes' && !data[k]).map(
          (k) => labels[k],
        );
      }
      return { case: summary, fields };
    }
    if (operation === 'propose') {
      keys(p, ['kind', 'id', 'patch', 'expectedVersion', 'section']);
      const kind = text(p.kind),
        id = kind === 'profile' ? String(auth.ownerId) : text(p.id);
      const version =
        typeof p.expectedVersion === 'number'
          ? String(integer(p.expectedVersion, 1))
          : text(p.expectedVersion, 50);
      await this.current(this.prisma, auth.ownerId, kind, id, version);
      const section = kind === 'self_itr' ? text(p.section, 40) : null;
      if (section && !MODULES.some((m) => m.id === section))
        throw new BadRequestException('Unknown return section');
      const patch =
        kind === 'profile' ? this.cleanPatch(kind, object(p.patch)) : {};
      if (
        (await this.prisma.mcpChange.count({
          where: {
            ownerId: auth.ownerId,
            status: 'pending',
            expiresAt: { gt: new Date() },
          },
        })) >= 50
      )
        throw new BadRequestException('Review existing pending changes first');
      const change = await this.prisma.mcpChange.create({
        data: {
          ownerId: auth.ownerId,
          grantId: auth.grantId,
          kind,
          resourceId: id,
          expectedVersion: version,
          section,
          patch,
          prepared: kind === 'profile',
          expiresAt: new Date(Date.now() + 30 * 60000),
        },
      });
      return this.changeSummary(change);
    }
    if (operation === 'change') {
      keys(p, ['id']);
      return this.changeSummary(
        await this.ownedChange(auth.ownerId, text(p.id)),
      );
    }
    throw new BadRequestException('Unsupported MCP operation');
  }

  private changeSummary(c: McpChange) {
    return {
      id: c.id,
      status:
        c.status === 'pending' && c.expiresAt <= new Date()
          ? 'expired'
          : c.status,
      approval_url: `${this.oauth.settings().app}/mcp/changes/${c.id}`,
    };
  }
  private async ownedChange(ownerId: number, id: string, db: Tx = this.prisma) {
    await this.oauth.customer(ownerId, db);
    const row = await db.mcpChange.findFirst({ where: { id, ownerId } });
    if (!row) throw new NotFoundException();
    return row;
  }
  private async pending(ownerId: number, id: string, revision: number, db: Tx) {
    const row = await this.ownedChange(ownerId, id, db);
    if (
      row.status !== 'pending' ||
      row.expiresAt <= new Date() ||
      row.revision !== revision
    )
      throw new ConflictException(
        'Change expired, was already reviewed or was edited. Reload it.',
      );
    const grant = await this.oauth.live(row.grantId, db);
    if (
      !grant ||
      grant.ownerId !== ownerId ||
      !Array.isArray(object(grant.data).scopes) ||
      !(object(grant.data).scopes as Prisma.JsonArray).includes(
        'filings:propose',
      )
    )
      throw new ConflictException('Connection was revoked');
    return row;
  }
  private fields(kind: string, section: string | null) {
    if (kind === 'self_itr')
      return MODULES.find((m) => m.id === section)!
        .fields.filter((f) => !f.hidden)
        .map((f) => ({
          key: f.key,
          label: f.label,
          kind: f.kind,
          options: f.options,
        }));
    return (kind === 'profile' ? PROFILE : APPLICATION).map((key) => ({
      key,
      label: labels[key],
      kind: key === 'email' ? 'email' : 'text',
      options: undefined as string[] | undefined,
    }));
  }
  private cleanPatch(
    kind: string,
    patch: Obj,
    section: string | null = null,
  ): Obj {
    if (kind === 'self_itr') {
      keys(patch, ['recordIndex', 'values']);
      const index = integer(patch.recordIndex, 0, 99);
      const module = MODULES.find((m) => m.id === section);
      if (!module || (module.singleton && index !== 0))
        throw new BadRequestException('Invalid return section');
      const values = this.cleanFields(
        object(patch.values),
        this.fields(kind, section),
      );
      return { recordIndex: index, values };
    }
    return this.cleanFields(patch, this.fields(kind, null));
  }
  private cleanFields(
    values: Obj,
    fields: ReturnType<McpAccessService['fields']>,
  ): Obj {
    keys(
      values,
      fields.map((f) => f.key),
    );
    if (!Object.keys(values).length)
      throw new BadRequestException('At least one changed field is required');
    for (const [key, value] of Object.entries(values)) {
      if (
        typeof value !== 'string' ||
        value.length > (key === 'notes' ? 2000 : 255)
      )
        throw new BadRequestException('Field value is too long or invalid');
      const field = fields.find((f) => f.key === key)!;
      if (value && field.options && !field.options.includes(value))
        throw new BadRequestException('Unsupported field option');
      if (
        value &&
        field.kind === 'amount' &&
        !/^-?\d+(\.\d{1,8})?$/.test(value)
      )
        throw new BadRequestException('Enter a decimal amount');
      if (
        value &&
        field.kind === 'email' &&
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
      )
        throw new BadRequestException('Invalid email');
      if (key === 'pincode' && value && !/^\d{6}$/.test(value))
        throw new BadRequestException('PIN code must contain six digits');
    }
    return values;
  }

  async view(ownerId: number, id: string) {
    const change = await this.ownedChange(ownerId, id);
    const row = await this.resource(
      this.prisma,
      ownerId,
      change.kind,
      change.resourceId,
    );
    const fields = this.fields(change.kind, change.section);
    let records: Obj[];
    if ('draft' in row)
      records = migrateDraft(row.draft).records[change.section!] ?? [];
    else if ('formData' in row) records = [object(row.formData ?? {})];
    else
      records = [
        Object.fromEntries(
          PROFILE.map((k) => [k, row[k as keyof typeof row] ?? '']),
        ) as Obj,
      ];
    // Only the selected editable section is exposed to the signed-in browser.
    records = records.map((record) =>
      Object.fromEntries(fields.map((f) => [f.key, record[f.key] ?? ''])),
    );
    return {
      ...this.changeSummary(change),
      kind: change.kind,
      section: change.section,
      patch: change.patch,
      revision: change.revision,
      prepared: change.prepared,
      fields,
      records,
      expiresAt: change.expiresAt,
    };
  }

  async prepare(ownerId: number, id: string, revision: number, patch: Obj) {
    return this.prisma.$transaction(
      async (tx) => {
        const change = await this.pending(ownerId, id, revision, tx);
        await this.current(
          tx,
          ownerId,
          change.kind,
          change.resourceId,
          change.expectedVersion,
        );
        const cleaned = this.cleanPatch(change.kind, patch, change.section);
        if (change.kind === 'self_itr') {
          const row = await tx.selfItrCase.findFirstOrThrow({
            where: { id: change.resourceId, ownerId },
          });
          const records =
            migrateDraft(row.draft).records[change.section!] ?? [];
          if (Number(cleaned.recordIndex) > records.length)
            throw new BadRequestException('Add records in order');
        }
        await tx.mcpChange.update({
          where: { id },
          data: { patch: cleaned, prepared: true, revision: { increment: 1 } },
        });
        return { revision: revision + 1, prepared: true };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async decide(
    ownerId: number,
    id: string,
    revision: number,
    approve: boolean,
  ) {
    return this.prisma.$transaction(
      async (tx) => {
        const change = await this.pending(ownerId, id, revision, tx);
        if (approve) {
          if (!change.prepared)
            throw new BadRequestException('Review the proposed values first');
          const row = await this.current(
            tx,
            ownerId,
            change.kind,
            change.resourceId,
            change.expectedVersion,
          );
          const patch = this.cleanPatch(
            change.kind,
            object(change.patch),
            change.section,
          );
          if ('draft' in row) {
            const draft = migrateDraft(row.draft);
            const records = [...(draft.records[change.section!] ?? [])];
            const index = Number(patch.recordIndex);
            if (index > records.length) throw new ConflictException();
            records[index] = {
              ...records[index],
              ...object(patch.values),
            } as Record<string, string>;
            draft.records[change.section!] = records;
            await this.itr.update(ownerId, row.id, row.version, draft, tx);
          } else if ('formData' in row) {
            const result = await tx.userService.updateMany({
              where: {
                id: row.id,
                userId: ownerId,
                updatedAt: row.updatedAt,
                status: { in: EDITABLE },
              },
              data: {
                formData: { ...object(row.formData ?? {}), ...patch },
                ...(typeof patch.notes === 'string'
                  ? { notes: patch.notes }
                  : {}),
              },
            });
            if (result.count !== 1) throw new ConflictException();
          } else {
            const result = await tx.user.updateMany({
              where: { id: ownerId, role: 'user', updatedAt: row.updatedAt },
              data: patch,
            });
            if (result.count !== 1) throw new ConflictException();
          }
        }
        const updated = await tx.mcpChange.update({
          where: { id },
          data: {
            status: approve ? 'applied' : 'rejected',
            revision: { increment: 1 },
          },
        });
        return this.changeSummary(updated);
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }
}
