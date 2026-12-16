/**
 * `npm run seed` — creates (or resets) the demo account from the command line.
 * Uses the same SeedService as POST /api/auth/demo.
 */
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { DEMO_EMAIL } from './seed/demo-data';
import { SeedService } from './seed.service';

async function run() {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    await app.get(SeedService).seedDemo();
    console.log(`Demo data ready. Sign in with the "Try the demo" button (account ${DEMO_EMAIL}).`);
  } finally {
    await app.close();
  }
}

run().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
