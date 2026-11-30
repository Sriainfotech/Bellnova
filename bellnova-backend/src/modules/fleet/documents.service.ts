import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import { createHash, randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import { DataSource } from 'typeorm';
import type { AppConfigService } from '../../config/config.helpers';
import { detectAllowedFileType } from '../../storage/file-type';
import { StorageService } from '../../storage/storage.service';
import { AuditService } from '../audit/audit.service';
import { ComplianceService, type SubjectRef } from './compliance.service';
import { isUnexpired } from './compliance-rules';
import {
  ComplianceDocument,
  ComplianceDocumentFile,
  DocumentType,
  type SubjectType,
} from './fleet.entities';

export interface NewDocument {
  documentType: string;
  documentNumber: string;
  issuingAuthority?: string;
  issueDate?: string;
  expiryDate?: string;
}

const MAX_FILES_PER_DOCUMENT = 10;

@Injectable()
export class DocumentsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(ConfigService) private readonly config: AppConfigService,
    private readonly compliance: ComplianceService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
  ) {}

  get maxUploadBytes(): number {
    return this.config.get('STORAGE_MAX_UPLOAD_MB', { infer: true }) * 1024 * 1024;
  }

  async list(
    organizationId: string,
    filter: { subjectType?: SubjectType; subjectId?: string },
  ): Promise<{ document: ComplianceDocument; files: ComplianceDocumentFile[] }[]> {
    await this.compliance.assertFleetPartner(organizationId);
    const documents = await this.dataSource.getRepository(ComplianceDocument).find({
      where: { organizationId, ...filter },
      order: { createdAt: 'DESC' },
    });
    if (documents.length === 0) return [];
    const files = await this.dataSource
      .getRepository(ComplianceDocumentFile)
      .createQueryBuilder('f')
      .where('f.document_id IN (:...ids)', { ids: documents.map((d) => d.id) })
      .orderBy('f.created_at', 'ASC')
      .getMany();
    return documents.map((document) => ({
      document,
      files: files.filter((f) => f.documentId === document.id),
    }));
  }

  async create(
    organizationId: string,
    subject: SubjectRef,
    input: NewDocument,
    actorUserId: string,
  ): Promise<ComplianceDocument> {
    return this.dataSource.transaction(async (tx) => {
      await this.compliance.resolveSubject(tx, organizationId, subject);

      const type = await tx
        .getRepository(DocumentType)
        .findOne({ where: { code: input.documentType } });
      if (!type) throw new BadRequestException(`Unknown document type: ${input.documentType}`);
      if (type.subjectType !== subject.type) {
        throw new BadRequestException(
          `Document type ${type.code} applies to ${type.subjectType}, not ${subject.type}`,
        );
      }
      if (type.requiresExpiry && !input.expiryDate) {
        throw new BadRequestException(`expiryDate is required for ${type.code}`);
      }
      const today = this.compliance.today();
      if (input.issueDate && input.issueDate > today) {
        throw new BadRequestException('issueDate cannot be in the future');
      }
      if (input.expiryDate && input.expiryDate < today) {
        throw new BadRequestException('This document has already expired');
      }
      if (input.issueDate && input.expiryDate && input.expiryDate < input.issueDate) {
        throw new BadRequestException('expiryDate must be on or after issueDate');
      }

      const repo = tx.getRepository(ComplianceDocument);
      const document = await repo.save(
        repo.create({
          organizationId,
          subjectType: subject.type,
          subjectId: subject.id,
          documentTypeCode: type.code,
          documentNumber: input.documentNumber.trim(),
          issuingAuthority: input.issuingAuthority?.trim() || null,
          issueDate: input.issueDate ?? null,
          expiryDate: input.expiryDate ?? null,
          verificationStatus: 'PENDING',
          createdByUserId: actorUserId,
        }),
      );
      await this.audit.record(
        {
          action: 'compliance_document.added',
          entityType: 'compliance_document',
          entityId: document.id,
          organizationId,
          actorUserId,
          // The document number itself is personal data and is never audited.
          metadata: { documentType: type.code, subjectType: subject.type, subjectId: subject.id },
        },
        tx,
      );
      return document;
    });
  }

  async addFile(
    organizationId: string,
    documentId: string,
    buffer: Buffer | undefined,
    actorUserId: string,
  ): Promise<ComplianceDocumentFile> {
    if (!buffer || buffer.length === 0) throw new BadRequestException('A file is required');
    if (buffer.length > this.maxUploadBytes) {
      throw new PayloadTooLargeException(
        `File exceeds the ${this.config.get('STORAGE_MAX_UPLOAD_MB', { infer: true })} MB limit`,
      );
    }
    const detected = detectAllowedFileType(buffer);
    if (!detected) {
      throw new UnsupportedMediaTypeException('Only PDF, JPEG and PNG files are accepted');
    }

    const document = await this.getDocument(organizationId, documentId);
    if (document.verificationStatus !== 'PENDING') {
      throw new ConflictException('Evidence can only be added to documents awaiting verification');
    }
    const count = await this.dataSource
      .getRepository(ComplianceDocumentFile)
      .count({ where: { documentId } });
    if (count >= MAX_FILES_PER_DOCUMENT) {
      throw new ConflictException(`A document can have at most ${MAX_FILES_PER_DOCUMENT} files`);
    }

    const fileId = randomUUID();
    const sha256 = createHash('sha256').update(buffer).digest('hex');
    // Key holds identifiers only: no names, numbers or client-supplied file names.
    const storageKey = `organizations/${organizationId}/compliance-documents/${documentId}/${fileId}.${detected.extension}`;
    await this.storage.putObject(storageKey, buffer, detected.contentType, sha256);

    return this.dataSource.transaction(async (tx) => {
      const repo = tx.getRepository(ComplianceDocumentFile);
      const file = await repo.save(
        repo.create({
          id: fileId,
          documentId,
          organizationId,
          storageKey,
          contentType: detected.contentType,
          sizeBytes: buffer.length,
          sha256,
          uploadedByUserId: actorUserId,
        }),
      );
      await this.audit.record(
        {
          action: 'compliance_document.file_uploaded',
          entityType: 'compliance_document',
          entityId: documentId,
          organizationId,
          actorUserId,
          metadata: { fileId, contentType: detected.contentType, sizeBytes: buffer.length, sha256 },
        },
        tx,
      );
      return file;
    });
  }

  async openFile(
    organizationId: string,
    documentId: string,
    fileId: string,
    actorUserId: string,
    viaPlatformOverride: boolean,
  ): Promise<{ file: ComplianceDocumentFile; documentType: string; stream: Readable }> {
    const document = await this.getDocument(organizationId, documentId);
    const file = await this.dataSource
      .getRepository(ComplianceDocumentFile)
      .findOne({ where: { id: fileId, documentId, organizationId } });
    if (!file) throw new NotFoundException('File not found');

    await this.audit.record({
      action: 'compliance_document.file_downloaded',
      entityType: 'compliance_document',
      entityId: documentId,
      organizationId,
      actorUserId,
      platformOverride: viaPlatformOverride,
      metadata: { fileId },
    });
    const stream = await this.storage.getObjectStream(file.storageKey);
    return { file, documentType: document.documentTypeCode, stream };
  }

  /** Reviewer verifies or rejects a document. */
  async decide(
    organizationId: string,
    documentId: string,
    decision: 'VERIFY' | 'REJECT',
    reason: string | undefined,
    actorUserId: string,
  ): Promise<ComplianceDocument> {
    if (decision === 'REJECT' && !reason?.trim()) {
      throw new BadRequestException('A reason is required to reject a document');
    }
    await this.compliance.assertNoConflictOfInterest(organizationId, actorUserId);

    return this.dataSource.transaction(async (tx) => {
      const repo = tx.getRepository(ComplianceDocument);
      const document = await repo.findOne({
        where: { id: documentId, organizationId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!document) throw new NotFoundException('Document not found');
      if (document.verificationStatus !== 'PENDING') {
        throw new ConflictException(`Document is already ${document.verificationStatus}`);
      }
      if (decision === 'VERIFY') {
        const files = await tx
          .getRepository(ComplianceDocumentFile)
          .count({ where: { documentId } });
        if (files === 0) {
          throw new BadRequestException('Upload at least one evidence file before verification');
        }
        if (!isUnexpired(document, this.compliance.today())) {
          throw new ConflictException('An expired document cannot be verified');
        }
      }

      document.verificationStatus = decision === 'VERIFY' ? 'VERIFIED' : 'REJECTED';
      document.verifiedByUserId = actorUserId;
      document.verifiedAt = new Date();
      document.rejectionReason = decision === 'REJECT' ? (reason?.trim() ?? null) : null;
      await repo.save(document);

      await this.audit.record(
        {
          action:
            decision === 'VERIFY' ? 'compliance_document.verified' : 'compliance_document.rejected',
          entityType: 'compliance_document',
          entityId: document.id,
          organizationId,
          actorUserId,
          reason: document.rejectionReason,
          metadata: {
            documentType: document.documentTypeCode,
            subjectType: document.subjectType,
            subjectId: document.subjectId,
          },
        },
        tx,
      );
      return document;
    });
  }

  private async getDocument(
    organizationId: string,
    documentId: string,
  ): Promise<ComplianceDocument> {
    await this.compliance.assertFleetPartner(organizationId);
    const document = await this.dataSource
      .getRepository(ComplianceDocument)
      .findOne({ where: { id: documentId, organizationId } });
    if (!document) throw new NotFoundException('Document not found');
    return document;
  }
}
