import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { AiClient } from '../ai/ai-client.service';
import { Public } from '../common/decorators/public.decorator';

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(private readonly ai: AiClient) {}

  @Public()
  @SkipThrottle()
  @Get()
  async health() {
    const status = await this.ai.status();
    return { status: 'ok' as const, ai: { enabled: status.enabled } };
  }
}
