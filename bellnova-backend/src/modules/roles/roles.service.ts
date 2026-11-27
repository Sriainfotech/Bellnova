import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { Role } from './role.entity';

@Injectable()
export class RolesService {
  constructor(@InjectRepository(Role) private readonly roles: Repository<Role>) {}

  findByCodes(codes: string[]): Promise<Role[]> {
    if (codes.length === 0) return Promise.resolve([]);
    return this.roles.find({ where: { code: In(codes) } });
  }

  findAll(): Promise<Role[]> {
    return this.roles.find({
      relations: { permissions: true },
      order: { scope: 'ASC', code: 'ASC' },
    });
  }
}
