export type CalendarKind = "gregorian" | "lunar";

export type DatePrecision =
  | "exact"
  | "year"
  | "month"
  | "circa"
  | "before"
  | "after"
  | "between";

export interface FlexDate {
  calendar: CalendarKind;
  precision: DatePrecision;
  year: number | null;
  month: number | null;
  day: number | null;
  isLeapMonth: boolean | null;
  endYear: number | null;
  rawText: string | null;
}

export type Gender = "M" | "F" | "O" | "U";

export interface Person {
  id: string;
  surname: string;
  middleName: string | null;
  givenName: string;
  courtesyName: string | null;
  artName: string | null;
  gender: Gender;
  generationNum: number | null;
  generationChar: string | null;
  branchName: string | null;
  birthDate: FlexDate | null;
  deathDate: FlexDate | null;
  isLiving: boolean;
  birthPlace: string | null;
  burialPlace: string | null;
  avatarAssetHash: string | null;
  lifePhotoHashes: string[];
  foreignName1: string | null;
  foreignName2: string | null;
  alias: string | null;
  currentResidence: string | null;
  occupation: string | null;
  organization: string | null;
  jobTitle: string | null;
  highestEducation: string | null;
  almaMater: string | null;
  phone1: string | null;
  phone2: string | null;
  email1: string | null;
  email2: string | null;
  imAccount1: string | null;
  imAccount2: string | null;
  imAccount3: string | null;
  socialUrl1: string | null;
  socialUrl2: string | null;
  bloodType: string | null;
  religion: string | null;
  notes: string | null;
  bioMarkdown: string;
  customFields: Record<string, string | number | boolean | null>;
  updatedAt: number;
  deletedAt: number | null;
  deviceId: string;
}

export type UnionType = "marriage" | "partnership" | "divorced" | "widowed";

export type ChildRelationType =
  | "biological"
  | "adopted"
  | "heir_in"
  | "heir_out"
  | "step";

export interface Family {
  id: string;
  partner1Id: string | null;
  partner2Id: string | null;
  unionType: UnionType;
  startDate: FlexDate | null;
  endDate: FlexDate | null;
  notes: string;
  updatedAt: number;
  deletedAt: number | null;
  deviceId: string;
}

export interface FamilyChild {
  familyId: string;
  childId: string;
  relationType: ChildRelationType;
  birthOrder: number;
  updatedAt: number;
  deletedAt: number | null;
  deviceId: string;
}

export interface LifeEvent {
  id: string;
  personId: string | null;
  familyId: string | null;
  eventType: string;
  title: string;
  eventDate: FlexDate | null;
  place: string | null;
  description: string;
  sourceCitation: string | null;
  updatedAt: number;
  deletedAt: number | null;
  deviceId: string;
}

export interface MediaAsset {
  sha256: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  caption: string | null;
  linkedPersonIds: string[];
  linkedEventIds: string[];
  updatedAt: number;
  deviceId: string;
}

export interface GenealogyMeta {
  familyName: string;
  hallName: string;
  ancestralHome: string;
  generationPoem: string;
  generationOffset: number;
  notes: string;
  updatedAt: number;
  deviceId: string;
}

export type QuickRelationKind = "parents" | "spouse" | "child" | "sibling";
