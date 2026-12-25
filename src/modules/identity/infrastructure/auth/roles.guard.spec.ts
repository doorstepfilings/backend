import {
  CanActivate,
  Controller,
  ExecutionContext,
  Get,
  INestApplication,
  UseGuards,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { Roles } from './roles.decorator';
import { RolesGuard } from './roles.guard';

@Controller('test-rbac')
@UseGuards(RolesGuard)
@Roles('super_admin')
class TestClassRoleController {
  @Get('class-only')
  classOnly() {
    return { ok: true };
  }

  @Get('method-override')
  @Roles('accountant', 'admin')
  methodOverride() {
    return { ok: true };
  }
}

@Controller('test-open')
@UseGuards(RolesGuard)
class TestOpenController {
  @Get('public')
  open() {
    return { ok: true };
  }
}

class HeaderRoleAuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<{
      headers: Record<string, string | undefined>;
      user?: { role?: string };
    }>();
    const role = req.headers['x-test-role'];
    if (role !== undefined) {
      req.user = { role };
    }
    return true;
  }
}

describe('RolesGuard', () => {
  const reflector = new Reflector();

  function canActivateWithReflector(
    handler: (...args: unknown[]) => unknown,
    targetClass: object,
    role?: string,
  ) {
    const guard = new RolesGuard(reflector);
    const context = {
      getHandler: () => handler,
      getClass: () => targetClass,
      switchToHttp: () => ({
        getRequest: () => (role === undefined ? {} : { user: { role } }),
      }),
    } as unknown as ExecutionContext;

    return guard.canActivate(context);
  }

  it('allows an explicitly assigned class-level role', () => {
    expect(
      canActivateWithReflector(
        TestClassRoleController.prototype.classOnly,
        TestClassRoleController,
        'super_admin',
      ),
    ).toBe(true);
  });

  it('does not grant access to roles that merely contain a required role name', () => {
    expect(
      canActivateWithReflector(
        TestClassRoleController.prototype.classOnly,
        TestClassRoleController,
        'not_super_admin',
      ),
    ).toBe(false);
    expect(
      canActivateWithReflector(
        TestClassRoleController.prototype.classOnly,
        TestClassRoleController,
        'super_admin_external',
      ),
    ).toBe(false);
  });

  it('denies missing actor or wrong role on class-protected routes', () => {
    expect(
      canActivateWithReflector(
        TestClassRoleController.prototype.classOnly,
        TestClassRoleController,
        'user',
      ),
    ).toBe(false);
    expect(
      canActivateWithReflector(
        TestClassRoleController.prototype.classOnly,
        TestClassRoleController,
        undefined,
      ),
    ).toBe(false);
  });

  it('prefers method-level @Roles override over class-level @Roles', () => {
    expect(
      canActivateWithReflector(
        TestClassRoleController.prototype.methodOverride,
        TestClassRoleController,
        'accountant',
      ),
    ).toBe(true);
    expect(
      canActivateWithReflector(
        TestClassRoleController.prototype.methodOverride,
        TestClassRoleController,
        'admin',
      ),
    ).toBe(true);
    expect(
      canActivateWithReflector(
        TestClassRoleController.prototype.methodOverride,
        TestClassRoleController,
        'super_admin',
      ),
    ).toBe(false);
  });

  it('allows routes with no @Roles metadata', () => {
    expect(
      canActivateWithReflector(
        TestOpenController.prototype.open,
        TestOpenController,
        undefined,
      ),
    ).toBe(true);
  });

  describe('HTTP integration with real Nest metadata', () => {
    let app: INestApplication<App>;

    beforeAll(async () => {
      const moduleRef = await Test.createTestingModule({
        controllers: [TestClassRoleController, TestOpenController],
        providers: [Reflector, RolesGuard],
      }).compile();

      app = moduleRef.createNestApplication();
      app.useGlobalGuards(new HeaderRoleAuthGuard());
      await app.init();
    });

    afterAll(async () => {
      await app.close();
    });

    it('enforces class-level @Roles on HTTP requests', async () => {
      await request(app.getHttpServer())
        .get('/test-rbac/class-only')
        .set('x-test-role', 'super_admin')
        .expect(200);

      await request(app.getHttpServer())
        .get('/test-rbac/class-only')
        .set('x-test-role', 'user')
        .expect(403);

      await request(app.getHttpServer())
        .get('/test-rbac/class-only')
        .expect(403);
    });

    it('enforces method-level @Roles override on HTTP requests', async () => {
      await request(app.getHttpServer())
        .get('/test-rbac/method-override')
        .set('x-test-role', 'accountant')
        .expect(200);

      await request(app.getHttpServer())
        .get('/test-rbac/method-override')
        .set('x-test-role', 'super_admin')
        .expect(403);
    });
  });
});
