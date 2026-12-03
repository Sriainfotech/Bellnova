import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, In } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { DocumentType, EquipmentItem, ServiceCategory } from './fleet.entities';

/**
 * Compliance catalogue: service categories, document types and the equipment
 * checklist. Changing it changes what is required for approval, so every
 * change is audited and needs `platform.compliance.configure`.
 */
@Injectable()
export class CatalogueService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly audit: AuditService,
  ) {}

  async get(): Promise<{
    serviceCategories: ServiceCategory[];
    documentTypes: DocumentType[];
    equipmentItems: EquipmentItem[];
  }> {
    const [serviceCategories, documentTypes, equipmentItems] = await Promise.all([
      this.dataSource.getRepository(ServiceCategory).find({
        relations: { requiredEquipment: true },
        order: { sortOrder: 'ASC' },
      }),
      this.dataSource
        .getRepository(DocumentType)
        .find({ order: { subjectType: 'ASC', code: 'ASC' } }),
      this.dataSource.getRepository(EquipmentItem).find({ order: { name: 'ASC' } }),
    ]);
    return { serviceCategories, documentTypes, equipmentItems };
  }

  async updateDocumentType(
    code: string,
    change: { isRequired?: boolean; requiresExpiry?: boolean },
    actorUserId: string,
  ): Promise<DocumentType> {
    if (change.isRequired === undefined && change.requiresExpiry === undefined) {
      throw new BadRequestException('Provide isRequired and/or requiresExpiry');
    }
    return this.dataSource.transaction(async (tx) => {
      const repo = tx.getRepository(DocumentType);
      const type = await repo.findOne({ where: { code } });
      if (!type) throw new NotFoundException('Document type not found');
      const previous = { isRequired: type.isRequired, requiresExpiry: type.requiresExpiry };
      // Only the fields that were sent: request objects carry unset fields as "undefined", which must not
      // overwrite the stored value or leak into the audit record.
      if (change.isRequired !== undefined) type.isRequired = change.isRequired;
      if (change.requiresExpiry !== undefined) type.requiresExpiry = change.requiresExpiry;
      await repo.save(type);
      await this.audit.record(
        {
          action: 'catalogue.document_type.updated',
          entityType: 'document_type',
          entityId: code,
          actorUserId,
          metadata: {
            previousRequired: previous.isRequired,
            required: type.isRequired,
            previousRequiresExpiry: previous.requiresExpiry,
            requiresExpiry: type.requiresExpiry,
          },
        },
        tx,
      );
      return type;
    });
  }

  async createEquipmentItem(
    name: string,
    description: string | undefined,
    actorUserId: string,
  ): Promise<EquipmentItem> {
    return this.dataSource.transaction(async (tx) => {
      const repo = tx.getRepository(EquipmentItem);
      if (await repo.exists({ where: { name: name.trim() } })) {
        throw new ConflictException('An equipment item with this name already exists');
      }
      const item = await repo.save(
        repo.create({
          name: name.trim(),
          description: description?.trim() || null,
          isActive: true,
        }),
      );
      await this.audit.record(
        {
          action: 'catalogue.equipment_item.created',
          entityType: 'equipment_item',
          entityId: item.id,
          actorUserId,
        },
        tx,
      );
      return item;
    });
  }

  async updateEquipmentItem(
    id: string,
    change: { name?: string; description?: string; isActive?: boolean },
    actorUserId: string,
  ): Promise<EquipmentItem> {
    return this.dataSource.transaction(async (tx) => {
      const repo = tx.getRepository(EquipmentItem);
      const item = await repo.findOne({ where: { id } });
      if (!item) throw new NotFoundException('Equipment item not found');
      if (change.name !== undefined) {
        const name = change.name.trim();
        if (name !== item.name && (await repo.exists({ where: { name } }))) {
          throw new ConflictException('An equipment item with this name already exists');
        }
        item.name = name;
      }
      if (change.description !== undefined) item.description = change.description.trim() || null;
      if (change.isActive !== undefined) item.isActive = change.isActive;
      await repo.save(item);
      await this.audit.record(
        {
          action: 'catalogue.equipment_item.updated',
          entityType: 'equipment_item',
          entityId: id,
          actorUserId,
          metadata: {
            changedFields: Object.entries(change)
              .filter(([, value]) => value !== undefined)
              .map(([key]) => key)
              .sort(),
          },
        },
        tx,
      );
      return item;
    });
  }

  /** Replaces the list of equipment required for a service category. */
  async setRequiredEquipment(
    categoryCode: string,
    equipmentItemIds: string[],
    actorUserId: string,
  ): Promise<ServiceCategory> {
    return this.dataSource.transaction(async (tx) => {
      const repo = tx.getRepository(ServiceCategory);
      const category = await repo.findOne({
        where: { code: categoryCode },
        relations: { requiredEquipment: true },
      });
      if (!category) throw new NotFoundException('Service category not found');
      const items = equipmentItemIds.length
        ? await tx
            .getRepository(EquipmentItem)
            .find({ where: { id: In(equipmentItemIds), isActive: true } })
        : [];
      if (items.length !== new Set(equipmentItemIds).size) {
        throw new BadRequestException('Unknown or inactive equipment item(s)');
      }
      const previous = category.requiredEquipment.map((i) => i.id).sort();
      category.requiredEquipment = items;
      await repo.save(category);
      await this.audit.record(
        {
          action: 'catalogue.required_equipment.updated',
          entityType: 'service_category',
          entityId: categoryCode,
          actorUserId,
          metadata: { previousItems: previous, items: items.map((i) => i.id).sort() },
        },
        tx,
      );
      return repo.findOneOrFail({
        where: { code: categoryCode },
        relations: { requiredEquipment: true },
      });
    });
  }
}
