import {
  readyResourceListings,
  settledResourceCatalog,
} from "../../threshold/preprocess/resourceCatalog";
import {
  scientistResourceListings,
  scientistResourceTypes,
} from "../components/scientistResources";

const catalog = () =>
  settledResourceCatalog(
    readyResourceListings({
      folders: ["faces.zip", "speech.zip", "mixed.zip"],
      sounds: ["siren.wav"],
      images: ["logo.png"],
    }),
  );

describe("scientist-facing resource listings", () => {
  it("puts loose files and archives in stimulus categories, with no Folders list", () => {
    const listings = scientistResourceListings(catalog(), {
      "faces.zip": "images",
      "speech.zip": "sound",
      "mixed.zip": "both",
    });

    expect(scientistResourceTypes).not.toContain("folders");
    expect(listings.sounds).toEqual({
      kind: "ready",
      names: ["siren.wav", "speech.zip", "mixed.zip"],
    });
    expect(listings.images).toEqual({
      kind: "ready",
      names: ["logo.png", "faces.zip", "mixed.zip"],
    });
  });

  it("propagates an unavailable archive listing to both stimulus categories", () => {
    const base = catalog();
    base.listings.folders = { kind: "failed", error: new Error("offline") };
    const listings = scientistResourceListings(base, {});

    expect(listings.sounds.kind).toBe("failed");
    expect(listings.images.kind).toBe("failed");
    expect(listings.fonts).toEqual({ kind: "ready", names: [] });
  });
});
