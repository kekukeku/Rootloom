import type {
  ChildRelationType,
  Family,
  FamilyChild,
  FlexDate,
  Gender,
  Person,
  QuickRelationKind,
  UnionType,
} from "./domain";

export interface AppErrorPayload {
  code: string;
  message: string;
}

export interface CreatePersonInput {
  surname: string;
  givenName: string;
  courtesyName?: string | null;
  artName?: string | null;
  gender?: Gender;
  generationNum?: number | null;
  generationChar?: string | null;
  branchName?: string | null;
  birthDate?: FlexDate | null;
  deathDate?: FlexDate | null;
  isLiving?: boolean;
  birthPlace?: string | null;
  burialPlace?: string | null;
  avatarAssetHash?: string | null;
  bioMarkdown?: string;
  customFields?: Record<string, string | number | boolean | null>;
}

export interface UpdatePersonInput {
  id: string;
  surname?: string;
  givenName?: string;
  courtesyName?: string | null;
  artName?: string | null;
  gender?: Gender;
  generationNum?: number | null;
  generationChar?: string | null;
  branchName?: string | null;
  birthDate?: FlexDate | null;
  deathDate?: FlexDate | null;
  isLiving?: boolean;
  birthPlace?: string | null;
  burialPlace?: string | null;
  avatarAssetHash?: string | null;
  bioMarkdown?: string;
  customFields?: Record<string, string | number | boolean | null>;
}

export interface SearchPersonResult {
  person: Person;
  snippet: string | null;
}

export interface CreateFamilyInput {
  partner1Id?: string | null;
  partner2Id?: string | null;
  unionType?: UnionType;
  startDate?: FlexDate | null;
  endDate?: FlexDate | null;
  notes?: string;
}

export interface UpdateFamilyInput {
  id: string;
  partner1Id?: string | null;
  partner2Id?: string | null;
  unionType?: UnionType;
  startDate?: FlexDate | null;
  endDate?: FlexDate | null;
  notes?: string;
}

export interface LinkChildInput {
  familyId: string;
  childId: string;
  relationType?: ChildRelationType;
  birthOrder?: number | null;
}

export interface QuickRelationInput {
  anchorPersonId: string;
  kind: QuickRelationKind;
  targetFamilyId?: string | null;
  childRelationType?: ChildRelationType | null;
  unionType?: UnionType | null;
  person?: CreatePersonInput | null;
}

export interface QuickRelationResult {
  createdPerson: Person;
  family: Family;
  familyChild: FamilyChild | null;
}

export interface CreateEventInput {
  personId?: string | null;
  familyId?: string | null;
  eventType: string;
  title: string;
  eventDate?: FlexDate | null;
  place?: string | null;
  description?: string;
  sourceCitation?: string | null;
}

export interface UpdateEventInput {
  id: string;
  eventType?: string;
  title?: string;
  eventDate?: FlexDate | null;
  place?: string | null;
  description?: string;
  sourceCitation?: string | null;
}

export interface UpdateMetaInput {
  familyName?: string;
  hallName?: string;
  ancestralHome?: string;
  generationPoem?: string;
  generationOffset?: number;
  notes?: string;
}

export interface CreateBlankGenealogyInput {
  familyName: string;
  hallName: string;
  ancestralHome: string;
  generationPoem: string;
  generationOffset: number;
  founderSurname: string;
  founderGivenName: string;
}

export interface KinshipStep {
  fromPersonId: string;
  toPersonId: string;
  toPersonName: string;
  relationCode: string;
  relationLabel: string;
  isNonBiological: boolean;
}

export interface KinshipResult {
  connected: boolean;
  fromPersonId: string;
  toPersonId: string;
  fromName: string;
  toName: string;
  titleFromTo: string;
  titleToFrom: string;
  generationDiff: number;
  distance: number;
  summary: string;
  path: KinshipStep[];
}

export type ValidationSeverity = "error" | "warning" | "info";

export interface ValidationIssue {
  id: string;
  severity: ValidationSeverity;
  code: string;
  title: string;
  message: string;
  personIds: string[];
  familyId: string | null;
}

export interface ValidationReport {
  totalIssues: number;
  errorCount: number;
  warningCount: number;
  infoCount: number;
  issues: ValidationIssue[];
}

export interface ImportSummary {
  personsImported: number;
  familiesImported: number;
  eventsImported: number;
  mediaImported: number;
  format: string;
}

export interface BackupSummary {
  path: string;
  personCount: number;
  familyCount: number;
  eventCount: number;
  mediaCount: number;
  sizeBytes: number;
}
