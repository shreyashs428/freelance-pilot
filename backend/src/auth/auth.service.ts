import { ConflictException, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { DbService } from '../common/database/db.service';
import { AppConfig } from '../config/app-config';
import { RagSyncService } from '../ai/rag-sync.service';
import { SeedService } from '../database/seed.service';
import { DEMO_EMAIL } from '../database/seed/demo-data';
import { cleanText } from '../common/utils/text';
import { Invoice } from '../invoices/invoice.entity';
import { User } from '../users/user.entity';
import { normalizeEmail, UsersService, type UserView } from '../users/users.service';
import { LoginDto, RegisterDto, UpdateMeDto } from './auth.dto';

export interface AuthResponse {
  accessToken: string;
  user: UserView;
}

export const BCRYPT_COST = 10;
// Compared against when the email is unknown, so both paths take similar time.
const DUMMY_HASH = '$2b$10$CwTycUXWue0Thq9StjUM0uJ8.ui4NHvYlSqLbuSA6dQ.0TFHiz8Pu';

@Injectable()
export class AuthService {
  constructor(
    private readonly db: DbService,
    private readonly jwt: JwtService,
    private readonly users: UsersService,
    private readonly config: AppConfig,
    private readonly seed: SeedService,
    private readonly ragSync: RagSyncService,
  ) {}

  async issue(user: User): Promise<AuthResponse> {
    const accessToken = await this.jwt.signAsync({ sub: user.id, email: user.email, sv: Number(user.sessionVersion) || 0 });
    return { accessToken, user: UsersService.toView(user) };
  }

  async register(dto: RegisterDto): Promise<AuthResponse> {
    const email = normalizeEmail(dto.email);
    // The demo account is created (and wiped, and handed to every visitor) by POST /auth/demo:
    // nobody may own that address, or their data would be reset and shared.
    if (email === DEMO_EMAIL) throw new ConflictException('This email address is reserved for the demo account');
    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_COST);
    const user = await this.db.write(async (m) => {
      if (await m.findOne(User, { where: { email } })) throw new ConflictException('An account with this email already exists');
      const u = m.create(User, {
        name: dto.name.trim(),
        email,
        passwordHash,
        hourlyRate: 50,
        currency: 'USD',
        timezone: dto.timezone ?? 'UTC',
      });
      return m.save(u);
    });
    return this.issue(user);
  }

  async login(dto: LoginDto): Promise<AuthResponse> {
    const user = await this.users.findByEmail(dto.email);
    const ok = await bcrypt.compare(dto.password, user?.passwordHash ?? DUMMY_HASH);
    if (!user || !ok) throw new UnauthorizedException('Invalid email or password');
    return this.issue(user);
  }

  async updateMe(user: User, dto: UpdateMeDto): Promise<UserView> {
    const saved = await this.db.write(async (m) => {
      const u = await m.findOneOrFail(User, { where: { id: user.id } });
      if (dto.name !== undefined) u.name = dto.name.trim();
      if (dto.hourlyRate !== undefined) u.hourlyRate = dto.hourlyRate;
      if (dto.currency !== undefined && dto.currency !== u.currency) {
        u.currency = dto.currency;
        // Drafts have not been sent to anyone yet: they follow the profile's currency. Sent and paid
        // invoices keep the currency they were issued in.
        await m.update(Invoice, { userId: u.id, status: 'draft' }, { currency: dto.currency });
        // Deal values, budgets and rates are written into the RAG corpus with the currency, but no row's
        // updatedAt changes: have the next sync resend every item (see User.corpusResetAt).
        u.corpusResetAt = new Date().toISOString();
      }
      if (dto.timezone !== undefined) u.timezone = dto.timezone;
      if (dto.businessName !== undefined) u.businessName = cleanText(dto.businessName);
      if (dto.businessAddress !== undefined) u.businessAddress = cleanText(dto.businessAddress);
      if (dto.taxId !== undefined) u.taxId = cleanText(dto.taxId);
      if (dto.paymentInstructions !== undefined) u.paymentInstructions = cleanText(dto.paymentInstructions);
      if (dto.defaultTaxRate !== undefined) u.defaultTaxRate = dto.defaultTaxRate;
      if (dto.paymentTermsDays !== undefined) u.paymentTermsDays = dto.paymentTermsDays;
      if (dto.monthlyIncomeGoal !== undefined) u.monthlyIncomeGoal = dto.monthlyIncomeGoal === null ? null : Math.round(dto.monthlyIncomeGoal * 100) / 100;
      u.updatedAt = new Date().toISOString();
      return m.save(u);
    });
    return UsersService.toView(saved);
  }

  /** Creates (or wipes and re-seeds) the demo account, then signs it in. */
  async demo(): Promise<AuthResponse> {
    if (!this.config.allowDemo) throw new ForbiddenException('Demo mode is disabled on this server');
    const user = await this.seed.seedDemo();
    const res = await this.issue(user);
    this.ragSync.notify(user.id, res.accessToken);
    return res;
  }
}
