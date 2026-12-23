import { resourcesFileTypes } from "../../threshold/preprocess/constants";
import {
  resourceListingFor,
  type ResourceCatalog,
  type ResourceListingState,
  type ResourceType,
} from "../../threshold/preprocess/resourceCatalog";
import { folderBelongsIn } from "./folderKinds";

/** Scientist categories hide the repository's sound/image ZIP storage detail. */
export type ScientistResourceType = Exclude<ResourceType, "folders">;
export type ScientistResourceListings = Record<
  ScientistResourceType,
  ResourceListingState
>;
export type FolderKind = "images" | "sound" | "both";
export type FolderKinds = Readonly<Record<string, FolderKind | undefined>>;

export const scientistResourceTypes: ScientistResourceType[] =
  resourcesFileTypes.filter(
    (type): type is ScientistResourceType => type !== "folders",
  );

/** One label source for every scientist-facing resource view. */
export const RESOURCE_TYPE_LABELS: Record<ScientistResourceType, string> = {
  fonts: "Fonts",
  forms: "Forms",
  texts: "Texts",
  sounds: "Sounds",
  images: "Images",
  code: "Code",
  impulseResponses: "Impulse responses",
  frequencyResponses: "Frequency responses",
  targetSoundLists: "Target sound lists",
  phrases: "Phrases",
};

export const resourceTypeLabel = (type: ScientistResourceType): string =>
  RESOURCE_TYPE_LABELS[type] ?? type;

/** Merge two storage listings without treating an unavailable one as empty. */
const combineListings = (
  loose: ResourceListingState,
  archives: ResourceListingState,
): ResourceListingState => {
  if (loose.kind === "failed") return loose;
  if (archives.kind === "failed") return archives;
  if (loose.kind !== "ready") return loose;
  if (archives.kind !== "ready") return archives;
  return { kind: "ready", names: [...loose.names, ...archives.names] };
};

const archiveListingFor = (
  catalog: ResourceCatalog,
  type: ScientistResourceType,
  kinds: FolderKinds,
): ResourceListingState => {
  const listing = resourceListingFor(catalog, "folders");
  if (listing.kind !== "ready") return listing;
  const category = type === "sounds" ? "sound" : "images";
  return {
    kind: "ready",
    names: listing.names.filter((name) =>
      folderBelongsIn(kinds[name], category),
    ),
  };
};

/** The canonical listings used by Compiler, Studio, and the assistant. */
export const scientistResourceListings = (
  catalog: ResourceCatalog,
  kinds: FolderKinds = {},
): ScientistResourceListings =>
  Object.fromEntries(
    scientistResourceTypes.map((type) => {
      const loose = resourceListingFor(catalog, type);
      return [
        type,
        type === "sounds" || type === "images"
          ? combineListings(loose, archiveListingFor(catalog, type, kinds))
          : loose,
      ];
    }),
  ) as ScientistResourceListings;
