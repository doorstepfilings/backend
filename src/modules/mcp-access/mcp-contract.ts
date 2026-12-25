import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  IsBoolean,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

export type Obj = Record<string, Prisma.JsonValue>;
export function object(value: unknown): Obj {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new BadRequestException('Invalid object');
  return value as Obj;
}
export function text(value: unknown, max = 255): string {
  if (typeof value !== 'string' || value.length > max || !value.length)
    throw new BadRequestException('Invalid text');
  return value;
}
export function integer(value: unknown, min = 0, max = 100000): number {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < min ||
    value > max
  )
    throw new BadRequestException('Invalid number');
  return value;
}
export function strings(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 10)
    throw new BadRequestException('Invalid list');
  return value.map((v) => text(v, 2048));
}
export function keys(value: Obj, allowed: string[]) {
  if (Object.keys(value).some((key) => !allowed.includes(key)))
    throw new BadRequestException('Unsupported field');
}
export const SCOPES = ['filings:read', 'filings:propose'];
export class BridgeDto {
  @IsString() @MaxLength(4096) token!: string;
  @IsObject() payload!: Obj;
}
export class ConsentDto {
  @IsBoolean() approve!: boolean;
}
export class PrepareDto {
  @IsInt() @Min(1) revision!: number;
  @IsObject() patch!: Obj;
}
export class DecisionDto {
  @IsInt() @Min(1) revision!: number;
  @IsBoolean() approve!: boolean;
}
export class PageDto {
  @IsOptional() @IsString() @MaxLength(100) cursor?: string;
}
