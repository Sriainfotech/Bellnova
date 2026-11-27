import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { User } from './user.entity';

@Injectable()
export class UsersService {
  constructor(@InjectRepository(User) private readonly users: Repository<User>) {}

  findById(id: string): Promise<User | null> {
    return this.users.findOne({ where: { id } });
  }

  /**
   * Returns the user with this phone number, creating it if necessary.
   * Safe under concurrency: a racing insert is resolved by the unique index.
   */
  async findOrCreateByPhone(
    phoneE164: string,
    manager?: EntityManager,
  ): Promise<{ user: User; created: boolean }> {
    const repo = manager ? manager.getRepository(User) : this.users;
    const existing = await repo.findOne({ where: { phoneE164 } });
    if (existing) return { user: existing, created: false };

    const inserted = await repo
      .createQueryBuilder()
      .insert()
      .values({ phoneE164 })
      .orIgnore()
      .returning('id')
      .execute();
    const user = await repo.findOneOrFail({ where: { phoneE164 } });
    // RETURNING yields a row only when this call performed the insert.
    const created = Array.isArray(inserted.raw) && inserted.raw.length > 0;
    return { user, created };
  }

  async updateDisplayName(id: string, displayName: string | null): Promise<User> {
    await this.users.update({ id }, { displayName });
    return this.users.findOneOrFail({ where: { id } });
  }
}
