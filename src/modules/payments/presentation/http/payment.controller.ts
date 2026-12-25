import {
  Controller,
  Post,
  Body,
  UseGuards,
  Param,
  ParseIntPipe,
  Get,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { JwtAuthGuard } from '../../../identity/infrastructure/auth/jwt-auth.guard';
import { CurrentAuthUser } from '../../../identity/presentation/http/current-auth-user.decorator';
import { PaymentService } from '../../application/payment.service';
import { successResponse } from '../../../../shared/http/api-response';
import { Roles } from '../../../identity/infrastructure/auth/roles.decorator';
import { RolesGuard } from '../../../identity/infrastructure/auth/roles.guard';
import {
  CreatePaymentOrderDto,
  VerifyPaymentDto,
  FailPaymentDto,
  PaymentReasonDto,
} from './dto/payment.dto';

@Controller('payments')
@UseGuards(JwtAuthGuard)
export class PaymentController {
  constructor(private readonly paymentService: PaymentService) {}

  @Post('razorpay/create-order')
  async createOrder(
    @CurrentAuthUser() user: { userId: number },
    @Body() body: CreatePaymentOrderDto,
  ) {
    const order = await this.paymentService.createOrder(
      user.userId,
      body.user_service_id,
    );
    return successResponse(order);
  }

  @Post('razorpay/order-single')
  async createLegacySingleOrder(
    @CurrentAuthUser() user: { userId: number },
    @Body() body: CreatePaymentOrderDto,
  ) {
    const order = await this.paymentService.createOrder(
      user.userId,
      body.user_service_id,
    );
    return successResponse(order);
  }

  @Post('razorpay/create-cart-order')
  async createCartOrder(@CurrentAuthUser() user: { userId: number }) {
    const order = await this.paymentService.createCartOrder(user.userId);
    return successResponse(order);
  }

  @Post('razorpay/order')
  async createLegacyCartOrder(@CurrentAuthUser() user: { userId: number }) {
    const order = await this.paymentService.createCartOrder(user.userId);
    return successResponse(order);
  }

  @Post('razorpay/verify')
  async verifyPayment(
    @CurrentAuthUser() user: { userId: number },
    @Body() payload: VerifyPaymentDto,
  ) {
    const result = await this.paymentService.verifyPayment(
      user.userId,
      payload,
    );
    return successResponse(result);
  }

  @Post('razorpay/fail')
  async failPayment(
    @CurrentAuthUser() user: { userId: number },
    @Body() body: FailPaymentDto,
  ) {
    const result = await this.paymentService.failPayment(
      user.userId,
      body.payment_id,
      body.reason,
    );
    return successResponse(result);
  }

  /**
   * Admin-only: Process a refund for a payment record.
   * POST /payments/:id/refund
   */
  @Post(':id/refund')
  @UseGuards(RolesGuard)
  @Roles('super_admin', 'admin')
  async processRefund(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: PaymentReasonDto,
  ) {
    return this.paymentService.processRefund(id, body.reason);
  }

  @Get('my-orders/:id/invoice')
  async downloadInvoice(
    @CurrentAuthUser() user: { userId: number },
    @Param('id', ParseIntPipe) id: number,
    @Res() res: Response,
  ) {
    const pdfBuffer = await this.paymentService.downloadInvoice(
      user.userId,
      id,
    );

    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="invoice_${id}.pdf"`,
      'Content-Length': pdfBuffer.length,
    });

    res.end(pdfBuffer);
  }
}
