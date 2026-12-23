// The row of small buttons on the Compiler's first screen. Scientist
// categories come from the same shared catalog used by Studio: no Folders
// button, with sound and image archives listed by stimulus category.
import React from "react";

import ResourceButton from "./ResourceButton";
import { useScientistResources } from "./components/useScientistResources";
import { scientistResourceTypes } from "./components/scientistResources";

// The resource types sharing the one Sound button.
const SOUND_TYPES = [
  "sounds",
  "impulseResponses",
  "frequencyResponses",
  "targetSoundLists",
];

export default function ResourceButtons({ resourceCatalog, onRetry, user }) {
  const { resourceListings, sorting } = useScientistResources(
    resourceCatalog,
    user,
  );

  return (
    <>
      {scientistResourceTypes
        .filter((fileType) => !SOUND_TYPES.includes(fileType))
        .map((fileType) => (
          <ResourceButton
            key={`resource-button-${fileType}`}
            name={fileType}
            listing={resourceListings[fileType]}
            counting={fileType === "images" && sorting}
            onRetry={onRetry}
            user={user}
          />
        ))}
      <ResourceButton
        key="resource-button-sound"
        name="sound"
        listings={SOUND_TYPES.map((type) => resourceListings[type])}
        counting={sorting}
        onRetry={onRetry}
      />
    </>
  );
}
