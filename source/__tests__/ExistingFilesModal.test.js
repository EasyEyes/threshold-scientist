import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import {
  readyResourceListings,
  settledResourceCatalog,
} from "../../threshold/preprocess/resourceCatalog";
import { ExistingFilesModal } from "../studio/components/ExistingFilesModal";

const resourceCatalog = settledResourceCatalog(
  readyResourceListings({
    folders: ["faces.zip", "speech.zip"],
    sounds: ["siren.wav"],
    images: ["logo.png"],
  }),
);
const folderKinds = { "faces.zip": "images", "speech.zip": "sound" };

describe("ExistingFilesModal scientist categories", () => {
  it("lists sound archives under Sounds and image archives under Images", () => {
    const { container } = render(
      <ExistingFilesModal
        resourceCatalog={resourceCatalog}
        folderKinds={folderKinds}
        needed={[
          {
            kind: "sound folder",
            filename: "speech.zip",
            params: ["soundBackground"],
          },
        ]}
        onClose={jest.fn()}
      />,
    );

    expect(screen.queryByText("Sound/image archives")).toBeNull();
    const categories = within(container.querySelector(".catalog-cats"));
    fireEvent.click(categories.getByText("Sounds"));
    expect(screen.getByText("siren.wav")).toBeTruthy();
    expect(screen.getByText("speech.zip")).toBeTruthy();
    expect(screen.queryByText("faces.zip")).toBeNull();
    expect(screen.getByTitle("Referenced by soundBackground")).toBeTruthy();

    fireEvent.click(categories.getByText("Images"));
    expect(screen.getByText("logo.png")).toBeTruthy();
    expect(screen.getByText("faces.zip")).toBeTruthy();
    expect(screen.queryByText("speech.zip")).toBeNull();
  });
});
