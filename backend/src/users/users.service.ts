import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from './user.entity';

export interface UserView {
  id: string;
  name: string;
  email: string;
  hourlyRate: number;
  currency: string;
  timezone: string;
  createdAt: string;
  businessName: string | null;
  businessAddress: string | null;
  taxId: string | null;
  paymentInstructions: string | null;
  defaultTaxRate: number;
  paymentTermsDays: number;
  monthlyIncomeGoal: number | null;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

@Injectable()
export class UsersService {
  constructor(@InjectRepository(User) private readonly repo: Repository<User>) {}

  findById(id: string): Promise<User | null> {
    return this.repo.findOne({ where: { id } });
  }

  findByEmail(email: string): Promise<User | null> {
    return this.repo.findOne({ where: { email: normalizeEmail(email) } });
  }

  static toView(u: User): UserView {
    return {
      id: u.id,
      name: u.name,
      email: u.email,
      hourlyRate: Number(u.hourlyRate),
      currency: u.currency,
      timezone: u.timezone,
      createdAt: u.createdAt,
      businessName: u.businessName ?? null,
      businessAddress: u.businessAddress ?? null,
      taxId: u.taxId ?? null,
      paymentInstructions: u.paymentInstructions ?? null,
      defaultTaxRate: Number(u.defaultTaxRate ?? 0),
      paymentTermsDays: Number(u.paymentTermsDays ?? 14),
      monthlyIncomeGoal: u.monthlyIncomeGoal === null || u.monthlyIncomeGoal === undefined ? null : Number(u.monthlyIncomeGoal),
    };
  }
}
