import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import { PrismaService } from '../../../shared/database/prisma.service';
import {
  Obj,
  object,
  SCOPES,
  strings,
  text,
} from '../presentation/dto/mcp-contract';

type Tx = Prisma.TransactionClient;
const lifetime = (seconds: number) => new Date(Date.now() + seconds * 1000);
const opaque = () => randomBytes(32).toString('base64url');
export const tokenKey = (kind: string, raw: string) =>
  `${kind}:${createHash('sha256').update(raw).digest('hex')}`;

@Injectable()
export class McpOAuthService {
  constructor(
    readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  settings() {
    if (this.config.get<string>('FILINGS_MCP_ENABLED') !== 'true')
      throw new ServiceUnavailableException('MCP is disabled');
    const readUrl = (key: string) => {
      const raw = this.config.get<string>(key) || '';
      let url: URL;
      try {
        url = new URL(raw);
      } catch {
        throw new ServiceUnavailableException(
          'MCP configuration is incomplete',
        );
      }
      if (
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        !['https:', 'http:'].includes(url.protocol) ||
        (url.protocol === 'http:' &&
          !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
      )
        throw new ServiceUnavailableException('Invalid MCP URL');
      return raw.replace(/\/$/, '');
    };
    const resource = readUrl('FILINGS_MCP_PUBLIC_URL');
    const issuer = readUrl('FILINGS_MCP_ISSUER_URL');
    const app = readUrl('FILINGS_MCP_APPLICATION_URL');
    return { resource, issuer, app };
  }

  bridge(key: string | undefined) {
    this.settings();
    const expected = this.config.get<string>('FILINGS_MCP_BRIDGE_SECRET') || '';
    if (
      expected.length < 32 ||
      !key ||
      key.length !== expected.length ||
      !timingSafeEqual(Buffer.from(key), Buffer.from(expected))
    )
      throw new UnauthorizedException();
  }

  async customer(ownerId: number, db: Tx = this.prisma) {
    const user = await db.user.findUnique({ where: { id: ownerId } });
    if (!user || user.role !== 'user')
      throw new ForbiddenException('Customer account required');
    return user;
  }

  async live(id: string, db: Tx = this.prisma) {
    return db.mcpState.findFirst({
      where: { id, expiresAt: { gt: new Date() } },
    });
  }

  async identity(raw: string, scope = 'filings:read', db: Tx = this.prisma) {
    const access = await this.live(tokenKey('access', raw), db);
    if (!access || !access.ownerId) throw new UnauthorizedException();
    const data = object(access.data);
    const grantId = text(data.grantId);
    const grant = await this.live(grantId, db);
    const cfg = this.settings();
    if (
      !grant ||
      grant.ownerId !== access.ownerId ||
      data.resource !== cfg.resource ||
      data.issuer !== cfg.issuer ||
      !strings(data.scopes).includes(scope)
    )
      throw new UnauthorizedException();
    await this.customer(access.ownerId, db);
    return {
      ownerId: access.ownerId,
      grantId,
      data,
      expiresAt: access.expiresAt,
    };
  }

  async introspect(raw: string) {
    try {
      const auth = await this.identity(raw);
      return {
        active: true,
        subject: String(auth.ownerId),
        client_id: auth.data.client_id,
        scopes: auth.data.scopes,
        resource: auth.data.resource,
        expires_at: Math.floor(auth.expiresAt.getTime() / 1000),
        claims: { iss: auth.data.issuer },
      };
    } catch (error) {
      if (
        error instanceof UnauthorizedException ||
        error instanceof ForbiddenException
      )
        return { active: false };
      throw error;
    }
  }

  allowedRedirect(raw: string) {
    const entries = (this.config.get<string>('FILINGS_MCP_REDIRECT_URIS') || '')
      .split(',')
      .map((v) => v.trim());
    if (!entries.includes(raw))
      throw new BadRequestException(
        'Callback is not enabled for this deployment',
      );
    const url = new URL(raw);
    if (
      url.hash ||
      url.username ||
      url.password ||
      !['https:', 'http:'].includes(url.protocol) ||
      (url.protocol === 'http:' &&
        !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
    )
      throw new BadRequestException('Invalid callback');
    return url;
  }

  async oauth(action: string, p: Obj) {
    const cfg = this.settings();
    if (action === 'client-register') {
      const client = object(p.client);
      if (client.token_endpoint_auth_method !== 'none' || client.client_secret)
        throw new BadRequestException('Only public PKCE clients are enabled');
      const redirects = strings(client.redirect_uris);
      if (!redirects.length) throw new BadRequestException('Callback required');
      redirects.forEach((v) => this.allowedRedirect(v));
      const scope = text(client.scope, 100).split(' ');
      if (
        !scope.includes('filings:read') ||
        scope.some((v) => !SCOPES.includes(v))
      )
        throw new BadRequestException('Invalid scopes');
      const count = await this.prisma.mcpState.count({
        where: { kind: 'client', expiresAt: { gt: new Date() } },
      });
      if (count >= 1000)
        throw new ServiceUnavailableException(
          'Client registration limit reached',
        );
      await this.prisma.mcpState.create({
        data: {
          id: `client:${text(client.client_id)}`,
          kind: 'client',
          data: client,
          expiresAt: lifetime(365 * 86400),
        },
      });
      return {};
    }
    if (action === 'client-get') {
      const client = await this.live(`client:${text(p.client_id)}`);
      return { value: client?.data ?? null };
    }
    if (action === 'authorize') {
      const clientId = text(p.client_id);
      const client = await this.live(`client:${clientId}`);
      if (!client) throw new UnauthorizedException();
      const params = object(p.params);
      const redirect = text(params.redirect_uri, 2048);
      this.allowedRedirect(redirect);
      if (
        !strings(object(client.data).redirect_uris).includes(redirect) ||
        params.resource !== cfg.resource
      )
        throw new BadRequestException('Invalid authorization target');
      const scopes = strings(params.scopes);
      if (
        !scopes.includes('filings:read') ||
        scopes.some((s) => !SCOPES.includes(s))
      )
        throw new BadRequestException('Invalid scope');
      if (!/^[A-Za-z0-9_-]{43}$/.test(text(params.code_challenge)))
        throw new BadRequestException('S256 PKCE is required');
      const id = randomUUID();
      await this.prisma.mcpState.create({
        data: {
          id: `request:${id}`,
          kind: 'request',
          data: { ...params, client_id: clientId },
          expiresAt: lifetime(600),
        },
      });
      return { url: `${cfg.app}/mcp/authorize/${id}` };
    }
    if (['code-load', 'refresh-load'].includes(action)) {
      const kind = action === 'code-load' ? 'code' : 'refresh';
      const row = await this.live(tokenKey(kind, text(p.token, 4096)));
      const data = row ? object(row.data) : null;
      const grant = data ? await this.live(text(data.grantId)) : null;
      if (!row || !data || !grant || data.client_id !== p.client_id)
        return { value: null };
      return {
        value: {
          ...data,
          subject: String(row.ownerId),
          expires_at: row.expiresAt.getTime() / 1000,
          ...(kind === 'code' ? { code: p.token } : { token: p.token }),
        },
      };
    }
    if (['code-exchange', 'refresh-exchange'].includes(action)) {
      const kind = action === 'code-exchange' ? 'code' : 'refresh';
      return this.prisma.$transaction(
        async (tx) => {
          const id = tokenKey(kind, text(p.token, 4096));
          const row = await this.live(id, tx);
          if (!row || !row.ownerId) throw new UnauthorizedException();
          const data = object(row.data);
          const grant = await this.live(text(data.grantId), tx);
          if (!grant || data.client_id !== p.client_id)
            throw new UnauthorizedException();
          await this.customer(row.ownerId, tx);
          const scopes =
            kind === 'refresh' ? strings(p.scopes) : strings(data.scopes);
          if (
            !scopes.includes('filings:read') ||
            scopes.some((s) => !strings(data.scopes).includes(s))
          )
            throw new ForbiddenException();
          // One-time code / rotating refresh. Serializable conflicts never issue a second pair.
          const consumed = await tx.mcpState.deleteMany({
            where: { id, expiresAt: { gt: new Date() } },
          });
          if (consumed.count !== 1) throw new UnauthorizedException();
          return this.issue(tx, row.ownerId, { ...data, scopes });
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    }
    if (action === 'revoke') {
      for (const kind of ['access', 'refresh']) {
        const row = await this.live(tokenKey(kind, text(p.token, 4096)));
        if (row)
          await this.prisma.mcpState.deleteMany({
            where: { id: text(object(row.data).grantId) },
          });
      }
      return {};
    }
    throw new BadRequestException('Unknown OAuth operation');
  }

  private async issue(tx: Tx, ownerId: number, data: Obj) {
    const access = opaque(),
      refresh = opaque();
    const cfg = this.settings();
    const common = {
      grantId: data.grantId,
      client_id: data.client_id,
      scopes: data.scopes,
      resource: cfg.resource,
      issuer: cfg.issuer,
    };
    await tx.mcpState.createMany({
      data: [
        {
          id: tokenKey('access', access),
          kind: 'access',
          ownerId,
          data: common,
          expiresAt: lifetime(900),
        },
        {
          id: tokenKey('refresh', refresh),
          kind: 'refresh',
          ownerId,
          data: common,
          expiresAt: lifetime(30 * 86400),
        },
      ],
    });
    return {
      access_token: access,
      refresh_token: refresh,
      token_type: 'Bearer',
      expires_in: 900,
      scope: strings(data.scopes).join(' '),
    };
  }

  async consentDetails(ownerId: number, id: string) {
    await this.customer(ownerId);
    const row = await this.live(`request:${id}`);
    if (!row) throw new NotFoundException('Connection request expired');
    const data = object(row.data);
    const client = await this.live(`client:${text(data.client_id)}`);
    if (!client) throw new NotFoundException();
    return {
      clientName: object(client.data).client_name || 'AI client',
      callback: new URL(text(data.redirect_uri)).origin,
      scopes: data.scopes,
    };
  }

  async consent(ownerId: number, id: string, approve: boolean) {
    return this.prisma.$transaction(
      async (tx) => {
        await this.customer(ownerId, tx);
        const row = await this.live(`request:${id}`, tx);
        if (!row) throw new NotFoundException('Connection request expired');
        const data = object(row.data);
        const redirect = this.allowedRedirect(text(data.redirect_uri, 2048));
        if (
          (await tx.mcpState
            .deleteMany({ where: { id: row.id } })
            .then((v) => v.count)) !== 1
        )
          throw new UnauthorizedException();
        if (approve) {
          const grantId = `grant:${randomUUID()}`,
            code = opaque();
          await tx.mcpState.create({
            data: {
              id: grantId,
              kind: 'grant',
              ownerId,
              data: { client_id: data.client_id, scopes: data.scopes },
              expiresAt: lifetime(30 * 86400),
            },
          });
          await tx.mcpState.create({
            data: {
              id: tokenKey('code', code),
              kind: 'code',
              ownerId,
              data: { ...data, grantId },
              expiresAt: lifetime(120),
            },
          });
          redirect.searchParams.set('code', code);
        } else redirect.searchParams.set('error', 'access_denied');
        if (typeof data.state === 'string')
          redirect.searchParams.set('state', data.state);
        return { redirect: redirect.toString() };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async connections(ownerId: number) {
    await this.customer(ownerId);
    const rows = await this.prisma.mcpState.findMany({
      where: { ownerId, kind: 'grant', expiresAt: { gt: new Date() } },
      take: 100,
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((row) => ({
      id: row.id,
      clientId: object(row.data).client_id,
      scopes: object(row.data).scopes,
      expiresAt: row.expiresAt,
    }));
  }

  async disconnect(ownerId: number, id: string) {
    await this.customer(ownerId);
    await this.prisma.mcpState.deleteMany({
      where: { id, ownerId, kind: 'grant' },
    });
    return { disconnected: true };
  }
}
