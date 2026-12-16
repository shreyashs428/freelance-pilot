import { Module } from '@nestjs/common';
import { SeedModule } from '../database/seed.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';

@Module({
  imports: [SeedModule],
  controllers: [AuthController],
  providers: [AuthService],
})
export class AuthModule {}
