import {
  Column,
  CreateDateColumn,
  Entity,
  JoinTable,
  ManyToMany,
  PrimaryColumn,
  PrimaryGeneratedColumn,
} from 'typeorm';

/**
 * Where a role can be held:
 *  - PERSONAL: implicit for every user acting on their own data (Patient/Attendant)
 *  - PLATFORM / HOSPITAL / FLEET_PARTNER: via a membership of that organisation type
 */
export type RoleScope = 'PERSONAL' | 'PLATFORM' | 'HOSPITAL' | 'FLEET_PARTNER';

@Entity({ name: 'permissions' })
export class Permission {
  @PrimaryColumn({ type: 'varchar', length: 80 })
  code!: string;

  @Column({ type: 'text' })
  description!: string;
}

@Entity({ name: 'roles' })
export class Role {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 40 })
  code!: string;

  @Column({ type: 'varchar', length: 80 })
  name!: string;

  @Column({ type: 'varchar', length: 20 })
  scope!: RoleScope;

  /** Proposed for MFA (OQ-007). Informational until the MFA method is approved. */
  @Column({ name: 'is_privileged', type: 'boolean', default: false })
  isPrivileged!: boolean;

  @Column({ type: 'text' })
  description!: string;

  @ManyToMany(() => Permission)
  @JoinTable({
    name: 'role_permissions',
    joinColumn: { name: 'role_id', referencedColumnName: 'id' },
    inverseJoinColumn: { name: 'permission_code', referencedColumnName: 'code' },
  })
  permissions!: Permission[];

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
