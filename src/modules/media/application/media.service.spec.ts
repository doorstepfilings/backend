import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MediaService } from './media.service';

describe('MediaService', () => {
  let service: MediaService;
  const prisma = {
    mediaAsset: {
      create: jest.fn(),
    },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    service = new MediaService(
      prisma as any,
      {
        get: jest.fn().mockReturnValue({ appUrl: 'http://localhost' }),
      } as unknown as ConfigService,
    );
  });

  it('rejects an upload folder outside the supported folder list before writing a file', async () => {
    const file = {
      buffer: Buffer.from('synthetic'),
      originalname: 'test.txt',
      mimetype: 'text/plain',
      size: 9,
    } as Express.Multer.File;

    await expect(
      service.uploadOne(file, '../../outside'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.mediaAsset.create).not.toHaveBeenCalled();
  });
  it.each([
    ['malicious.html', 'image/png', Buffer.from('<html>test</html>')],
    ['spoof.png', 'image/png', Buffer.from('not a PNG')],
    ['active.svg', 'image/svg+xml', Buffer.from('<svg/>')],
    ['empty.pdf', 'application/pdf', Buffer.alloc(0)],
  ])(
    'rejects untrusted media extension and content: %s',
    async (originalname, mimetype, buffer) => {
      await expect(
        service.uploadOne(
          {
            originalname,
            mimetype,
            buffer,
            size: buffer.length,
          } as Express.Multer.File,
          'catalog',
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.mediaAsset.create).not.toHaveBeenCalled();
    },
  );
});
