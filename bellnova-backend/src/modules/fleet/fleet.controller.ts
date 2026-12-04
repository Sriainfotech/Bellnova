import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  CurrentAccess,
  CurrentPrincipal,
  RequireOrganizationPermission,
} from '../access-control/access.decorators';
import type { AccessContext, AuthPrincipal } from '../access-control/access.types';
import { EligibilityResponse } from './dto/compliance-console.dto';
import { ComplianceService } from './compliance.service';
import { DocumentsService } from './documents.service';
import {
  CreateDocumentDto,
  CreateVehicleDto,
  DocumentDecisionDto,
  ExpiringQuery,
  ListDocumentsQuery,
  PartnerProfileDto,
  RecordEquipmentDto,
  RevealDocumentDto,
  RevealedDocumentResponse,
  ReviewDecisionDto,
  SubmitForReviewDto,
  UpdateVehicleDto,
} from './dto/fleet.dto';
import { ExpiryService } from './expiry.service';
import { fileView, partnerProfileView, vehicleView } from './fleet.mappers';
import { FleetService } from './fleet.service';

/** Hard upper bound for multer; the configured STORAGE_MAX_UPLOAD_MB is enforced in the service. */
const MULTER_HARD_LIMIT_BYTES = 50 * 1024 * 1024;

const READ = { platformPermission: 'platform.fleet.read' };
/** Reviewer actions: no organisation role holds `compliance.review`, so only platform reviewers pass (audited). */
const REVIEW = { platformPermission: 'platform.compliance.review' };

const orgId = (access: AccessContext): string => access.organizationId as string;

@ApiTags('Fleet partners')
@ApiBearerAuth()
@ApiParam({ name: 'organizationId', format: 'uuid' })
@Controller('organizations/:organizationId')
export class FleetController {
  constructor(
    private readonly fleet: FleetService,
    private readonly documents: DocumentsService,
    private readonly compliance: ComplianceService,
    private readonly expiry: ExpiryService,
  ) {}

  // --- Partner profile ---------------------------------------------------------

  @Get('partner-profile')
  @RequireOrganizationPermission('fleet.read', READ)
  @ApiOperation({ summary: 'Partner (KYC) profile; null until created' })
  async getProfile(@CurrentAccess() access: AccessContext) {
    const profile = await this.fleet.getPartnerProfile(orgId(access));
    return { profile: profile ? partnerProfileView(profile) : null };
  }

  @Put('partner-profile')
  @RequireOrganizationPermission('fleet.manage')
  @ApiOperation({ summary: 'Create or update the partner profile (DRAFT only)' })
  async putProfile(
    @CurrentAccess() access: AccessContext,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() body: PartnerProfileDto,
  ) {
    return partnerProfileView(
      await this.fleet.upsertPartnerProfile(orgId(access), body, principal.userId),
    );
  }

  // --- Vehicles ----------------------------------------------------------------

  @Get('vehicles')
  @RequireOrganizationPermission('fleet.read', READ)
  @ApiOperation({ summary: 'Vehicles with compliance status and live dispatch eligibility' })
  async listVehicles(@CurrentAccess() access: AccessContext) {
    const rows = await this.fleet.listVehicles(orgId(access));
    return rows.map((r) => vehicleView(r.vehicle, r.eligibility));
  }

  @Post('vehicles')
  @RequireOrganizationPermission('fleet.manage')
  @ApiOperation({ summary: 'Register a vehicle (starts in DRAFT)' })
  async createVehicle(
    @CurrentAccess() access: AccessContext,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() body: CreateVehicleDto,
  ) {
    return vehicleView(await this.fleet.createVehicle(orgId(access), body, principal.userId));
  }

  @Get('vehicles/:vehicleId')
  @RequireOrganizationPermission('fleet.read', READ)
  @ApiOperation({ summary: 'Vehicle detail with equipment record and dispatch eligibility' })
  async getVehicle(
    @CurrentAccess() access: AccessContext,
    @Param('vehicleId', new ParseUUIDPipe()) vehicleId: string,
  ) {
    const { vehicle, eligibility, equipment } = await this.fleet.getVehicle(
      orgId(access),
      vehicleId,
    );
    return vehicleView(vehicle, eligibility, equipment);
  }

  @Get('vehicles/:vehicleId/eligibility')
  @RequireOrganizationPermission('fleet.read', READ)
  @ApiOperation({
    summary: 'Eligibility API for one of the partner’s vehicles: status and reason codes only',
  })
  @ApiOkResponse({ type: EligibilityResponse })
  eligibility(
    @CurrentAccess() access: AccessContext,
    @Param('vehicleId', new ParseUUIDPipe()) vehicleId: string,
  ): Promise<EligibilityResponse> {
    return this.compliance.eligibilityOfVehicle(orgId(access), vehicleId);
  }

  @Patch('vehicles/:vehicleId')
  @RequireOrganizationPermission('fleet.manage')
  @ApiOperation({ summary: 'Edit vehicle details (DRAFT only)' })
  async updateVehicle(
    @CurrentAccess() access: AccessContext,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('vehicleId', new ParseUUIDPipe()) vehicleId: string,
    @Body() body: UpdateVehicleDto,
  ) {
    return vehicleView(
      await this.fleet.updateVehicle(orgId(access), vehicleId, body, principal.userId),
    );
  }

  @Put('vehicles/:vehicleId/equipment')
  @RequireOrganizationPermission('fleet.manage')
  @ApiOperation({ summary: 'Record equipment checklist items as present/absent (DRAFT only)' })
  async recordEquipment(
    @CurrentAccess() access: AccessContext,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('vehicleId', new ParseUUIDPipe()) vehicleId: string,
    @Body() body: RecordEquipmentDto,
  ) {
    const rows = await this.fleet.recordEquipment(
      orgId(access),
      vehicleId,
      body.items,
      principal.userId,
    );
    return rows.map((e) => ({
      equipmentItemId: e.equipmentItemId,
      isPresent: e.isPresent,
      recordedAt: e.recordedAt.toISOString(),
    }));
  }

  // --- Crew ----------------------------------------------------------------------

  @Get('crew')
  @RequireOrganizationPermission('fleet.read', READ)
  @ApiOperation({ summary: 'Drivers/EMTs with compliance status and live dispatch eligibility' })
  listCrew(@CurrentAccess() access: AccessContext) {
    return this.fleet.listCrew(orgId(access));
  }

  // --- Documents -----------------------------------------------------------------

  @Get('compliance-documents')
  @RequireOrganizationPermission('fleet.read', READ)
  @ApiOperation({ summary: 'Compliance documents (optionally for one subject)' })
  async listDocuments(
    @CurrentAccess() access: AccessContext,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Query() query: ListDocumentsQuery,
  ) {
    const rows = await this.documents.list(orgId(access), query);
    return this.documents.present(rows, principal.userId);
  }

  @Post('compliance-documents')
  @RequireOrganizationPermission('fleet.manage')
  @ApiOperation({ summary: 'Add a compliance document record (then upload evidence files)' })
  async createDocument(
    @CurrentAccess() access: AccessContext,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() body: CreateDocumentDto,
  ) {
    const { subjectType, subjectId, ...input } = body;
    return this.documents.presentOne(
      await this.documents.create(
        orgId(access),
        { type: subjectType, id: subjectId },
        input,
        principal.userId,
      ),
      principal.userId,
    );
  }

  @Post('compliance-documents/:documentId/files')
  @RequireOrganizationPermission('fleet.manage')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MULTER_HARD_LIMIT_BYTES, files: 1 } }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } },
  })
  @ApiOperation({ summary: 'Upload an evidence file (PDF, JPEG or PNG)' })
  async uploadFile(
    @CurrentAccess() access: AccessContext,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('documentId', new ParseUUIDPipe()) documentId: string,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    return fileView(
      await this.documents.addFile(orgId(access), documentId, file?.buffer, principal.userId),
    );
  }

  @Get('compliance-documents/:documentId/files/:fileId')
  @RequireOrganizationPermission('fleet.read', READ)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Download an evidence file (authorised and audited; sensitive types need a reveal)',
  })
  @ApiResponse({ status: 423, description: 'Sensitive document: reveal it (with a reason) first' })
  async downloadFile(
    @CurrentAccess() access: AccessContext,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('documentId', new ParseUUIDPipe()) documentId: string,
    @Param('fileId', new ParseUUIDPipe()) fileId: string,
  ): Promise<StreamableFile> {
    const { file, documentType, stream } = await this.documents.openFile(
      orgId(access),
      documentId,
      fileId,
      principal.userId,
      access.viaPlatformOverride,
    );
    const extension = file.storageKey.split('.').pop();
    return new StreamableFile(stream, {
      type: file.contentType,
      length: file.sizeBytes,
      disposition: `attachment; filename="${documentType.toLowerCase()}-${file.id}.${extension}"`,
    });
  }

  @Post('compliance-documents/:documentId/verification')
  @RequireOrganizationPermission('compliance.review', REVIEW)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reviewer: verify or reject a document' })
  async decideDocument(
    @CurrentAccess() access: AccessContext,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('documentId', new ParseUUIDPipe()) documentId: string,
    @Body() body: DocumentDecisionDto,
  ) {
    return this.documents.presentOne(
      await this.documents.decide(
        orgId(access),
        documentId,
        body.decision,
        body.reason,
        principal.userId,
      ),
      principal.userId,
    );
  }

  @Post('compliance-documents/:documentId/reveal')
  @RequireOrganizationPermission('documents.reveal', {
    platformPermission: 'platform.documents.reveal',
  })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Reveal a sensitive document (number and file) for a short window. Reason required.',
  })
  @ApiOkResponse({ type: RevealedDocumentResponse })
  reveal(
    @CurrentAccess() access: AccessContext,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('documentId', new ParseUUIDPipe()) documentId: string,
    @Body() body: RevealDocumentDto,
  ): Promise<RevealedDocumentResponse> {
    return this.documents.reveal(orgId(access), documentId, body.reason, principal.userId);
  }

  // --- Workflow ------------------------------------------------------------------

  @Post('compliance/submit')
  @RequireOrganizationPermission('fleet.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Submit the partner, a vehicle or a crew member for review' })
  async submit(
    @CurrentAccess() access: AccessContext,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() body: SubmitForReviewDto,
  ) {
    const status = await this.compliance.submit(
      orgId(access),
      { type: body.subjectType, id: body.subjectId },
      principal.userId,
    );
    return { subjectType: body.subjectType, subjectId: body.subjectId, complianceStatus: status };
  }

  @Post('compliance/reviews')
  @RequireOrganizationPermission('compliance.review', REVIEW)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reviewer: approve, return, reject, suspend or reinstate a resource' })
  async review(
    @CurrentAccess() access: AccessContext,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() body: ReviewDecisionDto,
  ) {
    const status = await this.compliance.review(
      orgId(access),
      { type: body.subjectType, id: body.subjectId },
      body.decision,
      body.reason,
      principal.userId,
    );
    return { subjectType: body.subjectType, subjectId: body.subjectId, complianceStatus: status };
  }

  @Get('compliance/expiring')
  @RequireOrganizationPermission('fleet.read', READ)
  @ApiOperation({ summary: 'Verified documents expiring within N days (expiry dashboard)' })
  async expiring(@CurrentAccess() access: AccessContext, @Query() query: ExpiringQuery) {
    await this.compliance.assertFleetPartner(orgId(access));
    return this.expiry.expiringDocuments(query.withinDays, { organizationId: orgId(access) });
  }
}
