import 'reflect-metadata';
import { JwtAuthGuard } from '../../../identity/infrastructure/auth/jwt-auth.guard';
import { RolesGuard } from '../../../identity/infrastructure/auth/roles.guard';
import { MediaController } from './media.controller';

describe('MediaController write authorization', () => {
    it.each(['uploadOne', 'uploadMany', 'delete'])('%s requires an authenticated super admin', (method) => {
        const handler = MediaController.prototype[method as keyof MediaController];
        expect(Reflect.getMetadata('__guards__', handler)).toEqual([
            JwtAuthGuard,
            RolesGuard,
        ]);
        expect(Reflect.getMetadata('roles', handler)).toEqual(['super_admin']);
    });
});
