import { useEffect, useMemo, useState } from "react";
import {
  resourceListingFor,
  type ResourceCatalog,
} from "../../threshold/preprocess/resourceCatalog";
import { loadFolderKinds } from "./folderKinds";
import {
  scientistResourceListings,
  type FolderKinds,
} from "./scientistResources";

/** Load ZIP kinds once per view and derive the shared scientist categories. */
export const useScientistResources = (
  resourceCatalog: ResourceCatalog,
  user: any,
) => {
  const folders = resourceListingFor(resourceCatalog, "folders");
  const folderNames = useMemo(
    () => (folders.kind === "ready" ? folders.names : []),
    [folders],
  );
  const namesKey = folderNames.join("\n");
  const userId = user?.id;
  const key = `${userId ?? ""}\n${namesKey}`;
  const [state, setState] = useState<{
    key: string;
    kinds: FolderKinds;
    settled: boolean;
  }>({ key, kinds: {}, settled: false });

  useEffect(() => {
    let cancelled = false;
    setState({ key, kinds: {}, settled: false });
    void Promise.resolve(
      loadFolderKinds(
        user,
        namesKey ? namesKey.split("\n") : [],
        (name: string, kind: FolderKinds[string]) =>
          setState((known) =>
            known.key === key
              ? { ...known, kinds: { ...known.kinds, [name]: kind } }
              : known,
          ),
        () => cancelled,
      ),
    ).finally(() => {
      if (!cancelled)
        setState((known) =>
          known.key === key ? { ...known, settled: true } : known,
        );
    });
    return () => {
      cancelled = true;
    };
    // An account's identity, not its frequently copied object, owns the cache.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const current = state.key === key;
  const folderKinds = current ? state.kinds : {};
  return {
    resourceListings: useMemo(
      () => scientistResourceListings(resourceCatalog, folderKinds),
      [resourceCatalog, folderKinds],
    ),
    folderKinds,
    sorting: folderNames.length > 0 && !(current && state.settled),
  };
};
