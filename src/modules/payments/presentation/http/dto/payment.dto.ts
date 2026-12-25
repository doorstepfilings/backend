import {
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';

export class CreatePaymentOrderDto {
  @IsInt()
  @Min(1)
  user_service_id!: number;
}

export class VerifyPaymentDto {
  @IsInt()
  @Min(1)
  payment_id!: number;
  @IsOptional()
  @IsBoolean()
  is_cart?: boolean;
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  razorpay_order_id!: string;
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  razorpay_payment_id!: string;
  @IsString()
  @Matches(/^[a-fA-F0-9]{64}$/)
  razorpay_signature!: string;
}

export class PaymentReasonDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class FailPaymentDto extends PaymentReasonDto {
  @IsInt()
  @Min(1)
  payment_id!: number;
}
