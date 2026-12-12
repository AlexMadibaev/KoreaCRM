import { Body, Controller, Get, Post, Req, UseGuards, BadRequestException } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { z } from 'zod';
import { AuthService } from './auth.service';
import { AccessGuard, RequirePermission } from './guards';
import type { AccessContext } from './policy';

const storeCode = z.string().trim().min(2).max(40);
const loginSchema = z.object({ login: z.string().min(1), password: z.string().min(1), deviceId: z.string().min(1).max(150).optional(), storeCode: storeCode.optional() });
const posCodeSchema = z.object({ code: z.string().trim().min(13).max(64), deviceId: z.string().min(1).max(150), storeCode: storeCode.optional() });
const refreshSchema = z.object({ refreshToken: z.string().min(1), deviceId: z.string().min(1).optional() });
const launchSchema = z.object({ launchToken: z.string().min(40).max(100) });

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new BadRequestException(result.error.flatten());
  return result.data;
}

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('web-pos-launch')
  @ApiBearerAuth()
  @UseGuards(AccessGuard)
  @RequirePermission('sales.create')
  webPosLaunch(@Req() request: Request & { access: AccessContext }) {
    return this.auth.createWebPosLaunch(request.access);
  }

  @Post('web-pos-context')
  webPosContext(@Body() body: unknown) {
    return this.auth.webPosContext(parse(launchSchema, body).launchToken);
  }

  @Post('web-pos-session')
  webPosSession(@Body() body: unknown) {
    const input = parse(launchSchema.extend({ deviceId: z.string().regex(/^POS-(?:WEB-)?[0-9a-f-]{36}$/i), storeId: z.uuid() }), body);
    return this.auth.startWebPosSession(input.launchToken, input.deviceId, input.storeId);
  }

  @Post('pos-store')
  posStore(@Body() body: unknown) {
    const input = parse(z.object({ storeCode, deviceId: z.string().trim().min(1).max(100).optional() }), body);
    return this.auth.posStore(input.storeCode, input.deviceId);
  }

  @Post('pos-password-context')
  passwordPosContext(@Body() body: unknown) {
    const input = parse(z.object({ login: z.string().trim().min(1).max(100), password: z.string().min(1).max(1024), deviceId: z.string().regex(/^POS-(?:WEB-)?[0-9a-f-]{36}$/i) }), body);
    return this.auth.passwordPosContext(input.login, input.password, input.deviceId);
  }

  @Post('login')
  login(@Body() body: unknown) {
    const input = parse(loginSchema, body);
    return this.auth.login(input.login, input.password, input.deviceId, input.storeCode);
  }

  @Post('pos-code')
  loginWithPosCode(@Body() body: unknown, @Req() request: Request) {
    const input = parse(posCodeSchema, body);
    return this.auth.loginWithPosCode(input.code, input.deviceId, request.ip ?? 'unknown', input.storeCode);
  }

  @Post('refresh')
  refresh(@Body() body: unknown) {
    const input = parse(refreshSchema, body);
    return this.auth.refresh(input.refreshToken, input.deviceId);
  }

  @Post('logout')
  logout(@Body() body: unknown) {
    const input = parse(refreshSchema, body);
    return this.auth.logout(input.refreshToken);
  }

  @Get('me')
  @ApiBearerAuth()
  @UseGuards(AccessGuard)
  me(@Req() request: Request & { access: { userId: string; posDeviceId?: string } }) {
    return this.auth.context(request.access.userId, request.access.posDeviceId);
  }
}
