import { useEffect, useMemo, useRef, useState } from "react";
import {
  alphabeticalInsertIndex,
  matrixToState,
  newId,
  skippedCells,
  stateToMatrix,
  toggleConditionEnabled,
  type TableState,
} from "./tableModel";
import { runValidation, type Alert, type PhraseSource } from "./validation";
import { parsePhraseFile } from "../components/parsePhraseFile";
import type { ExperimentTable } from "../../threshold/preprocess/experimentTable";
import { fileToMatrix, parseCsvString } from "./fileImport";
import { EXAMPLES } from "./examples";
import { TEMPLATES } from "./templates";
import { checkResources } from "./resources";
import { exportSourceZip, exportXlsx, tableToCsvFile } from "./exporters";
import { glossaryVersion, parameterCount } from "./glossary";
import {
  FLASH_MS,
  FLASH_STAGGER_CAP,
  FLASH_STAGGER_MS,
  Grid,
  revealDurationMs,
  type RowFlash,
  type TableReveal,
} from "./components/Grid";
import { AlertPanel } from "./components/AlertPanel";
import { GlossaryPanel } from "./components/GlossaryPanel";
import { ResourcePanel } from "./components/ResourcePanel";
import { ExistingFilesModal } from "./components/ExistingFilesModal";
import { PastExperimentsModal } from "./components/PastExperimentsModal";
import type { PastExperimentsApi } from "./pastExperiments";
import type { ResourceCatalog } from "../../threshold/preprocess/resourceCatalog";
import { ParamCatalog } from "./components/ParamCatalog";
import { ParamAutocomplete } from "./components/ParamAutocomplete";
import {
  openPreviewPlaceholder,
  previewSupported,
  registerPreviewWorker,
} from "./preview";
import { warmHostedRuntime } from "../../threshold/preprocess/hostedRuntime";
import { useScientistResources } from "../components/useScientistResources";
import { AssistantPanel } from "./assistant/AssistantPanel";
import {
  valueIndexToLetter,
  type AssistantContext,
  type GridFocus,
} from "./assistant/tools";
import "./styles.css";

interface Props {
  /**
   * Return to the classic compiler view. The panel has no button for it (the
   * navbar's Compiler tab does that); App still passes it for completeness.
   */
  onClose?: () => void;
  /**
   * Studio compile: hands the table (as csv) plus the resource files to the
   * compiler's own drop handler — the same checks and steps as dropping the
   * files on the compiler page, run as a "studio" compile (compileMode.ts):
   * the Studio-only optimizations and, when a runtime is published, the thin
   * experiment repository. The "Compile" button. Resolves true once handed
   * over.
   */
  onCompile: (files: File[]) => Promise<boolean>;
  /**
   * "Run locally" (the preview): the same files and the same compile up to
   * validation, then the experiment opens in `placeholder` (a tab opened on
   * the click) served from the browser — nothing is uploaded. Resolves true
   * once handed over.
   */
  onPreview: (files: File[], placeholder: Window | null) => Promise<boolean>;
  /**
   * Download source, signed in: the same files, packaged by the compiler's
   * own pre-compile export (exportStudyBeforeCompiling) together with every
   * resource the table names from EasyEyesResources, into
   * `<name>.raw.source.zip` — what the Compiler tab's "Select file to
   * download raw source" produces. Resolves true once the download started.
   * Signed out (or when absent) the Studio packages the table and the files
   * dropped here itself.
   */
  onDownloadSource?: (files: File[]) => Promise<boolean>;
  /**
   * Reads a phrase file from the signed-in user's EasyEyesResources
   * `phrases/` folder (null when absent or signed out) — the compile's own
   * fetchPhraseFromRepo, so the live checks resolve ~tilde values from the
   * same file the compile will.
   */
  fetchUserPhraseFile?: (name: string) => Promise<File | null>;
  /** EasyEyesResources listing states, shared with the Compiler tab. */
  resourceCatalog: ResourceCatalog;
  /** Signed-in account used to classify sound and image archives. */
  user?: any;
  onRetryResources?: () => void;
  signedIn: boolean;
  /**
   * The signed-in scientist's past compiled experiments (pastExperiments.ts):
   * the "Open past experiment…" button reads one's table from its Pavlovia
   * repository into the grid. Null when signed out (the button is hidden).
   */
  pastExperiments?: PastExperimentsApi | null;
}

/**
 * EasyEyes Studio — a live experiment-table editor that runs the compiler's
 * own checks on every keystroke. Rendered inside the compiler page from the
 * Studio navbar tab (/compiler/studio); the page's own navbar stays, so this panel
 * has none. App keeps it mounted (hidden) once opened, so the table survives
 * a round trip to the compiler view.
 * The glossary registry must be initialized before this mounts — the lazy
 * loader in App.js guarantees that (see ensureGlossaryReady).
 */
export default function StudioPanel({
  onCompile,
  onPreview,
  onDownloadSource,
  fetchUserPhraseFile,
  resourceCatalog,
  user,
  onRetryResources,
  signedIn,
  pastExperiments = null,
}: Props) {
  const [table, setTable] = useState<TableState>(() =>
    matrixToState(parseCsvString(EXAMPLES["Demo experiment"])),
  );
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [expTable, setExpTable] = useState<ExperimentTable | null>(null);
  const [checkedData, setCheckedData] = useState<string[][] | null>(null);
  const [selectedParam, setSelectedParam] = useState<string | null>(null);
  // The last thing clicked in the grid — a row, or a cell with its column —
  // shown in the assistant's context strip and sent to the model as "this
  // cell". Dropped if the row has since gone.
  const [gridFocus, setGridFocus] = useState<GridFocus | null>(null);
  // The element in the title row that holds the assistant's button.
  const [assistantSlot, setAssistantSlot] = useState<HTMLElement | null>(null);
  // Rows to light up (in order — the grid staggers them) and a generation
  // counter so a second flash of the same rows restarts the animation.
  const [flash, setFlash] = useState<RowFlash | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // A freshly built table: the grid writes it in cell by cell.
  const [reveal, setReveal] = useState<TableReveal | null>(null);
  const revealTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [phrase, setPhrase] = useState<PhraseSource | null>(null);
  const [namedPhrase, setNamedPhrase] = useState<PhraseSource | null>(null);
  const [phraseLoading, setPhraseLoading] = useState(false);
  const [namedPhraseLoading, setNamedPhraseLoading] = useState(false);
  const [name, setName] = useState("myDemoExperiment");
  const [validating, setValidating] = useState(false);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [existingOpen, setExistingOpen] = useState(false);
  const [pastOpen, setPastOpen] = useState(false);
  const [compiling, setCompiling] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { folderKinds, sorting: resourcesSorting } = useScientistResources(
    resourceCatalog,
    user,
  );

  // Have the preview's service worker active, and the hosted runtime (the
  // published npm version on jsDelivr, its integrity hashes and the small
  // runtime files a Studio compile commits) resolved, before either is first
  // needed. A no-op until the build publishes a version.
  useEffect(() => {
    registerPreviewWorker();
    warmHostedRuntime();
  }, []);

  // The phrase file that resolves ~tilde values, chosen exactly as the compile
  // chooses it (main.ts / selectPhraseSource): the file
  // _languagePhrasesSpreadsheet names, taken from the files dropped here if
  // one has that name, otherwise read from the signed-in user's
  // EasyEyesResources phrases/ folder. Repo reads are cached per name; the
  // cache is dropped whenever the resource lists refresh (e.g. after an
  // upload), so a newer copy is picked up.
  const requestedPhraseFile = useMemo(
    () =>
      table.rows
        .find((r) => r.name === "_languagePhrasesSpreadsheet")
        ?.values[0]?.trim() ?? "",
    [table],
  );
  const requestedNamedPhraseFile = useMemo(
    () =>
      table.rows
        .find((r) => r.name === "_phrasesSpreadsheet")
        ?.values[0]?.trim() ?? "",
    [table],
  );
  const repoPhraseFiles = useRef(new Map<string, Promise<File | null>>());
  useEffect(() => {
    repoPhraseFiles.current = new Map();
  }, [resourceCatalog, signedIn]);
  useEffect(() => {
    if (!requestedPhraseFile) {
      setPhrase(null);
      setPhraseLoading(false);
      return;
    }
    let stale = false;
    const dropped = files.find((f) => f.name === requestedPhraseFile);
    let source: Promise<File | null>;
    if (dropped) source = Promise.resolve(dropped);
    else if (signedIn && fetchUserPhraseFile) {
      const cached = repoPhraseFiles.current.get(requestedPhraseFile);
      source =
        cached ?? fetchUserPhraseFile(requestedPhraseFile).catch(() => null);
      repoPhraseFiles.current.set(requestedPhraseFile, source);
    } else source = Promise.resolve(null);

    setPhraseLoading(true);
    source
      .then((file) => (file ? parsePhraseFile(file) : null))
      .then((parsed) => {
        if (stale) return;
        setPhrase(
          parsed
            ? {
                fileName: requestedPhraseFile,
                origin: dropped ? "dropped" : "resources",
                table: parsed.phraseTable,
                sourceLanguageCode: parsed.sourceLanguageCode,
                availableLanguageCodes: parsed.availableLanguageCodes,
              }
            : null,
        );
        setPhraseLoading(false);
      })
      .catch(() => {
        if (stale) return;
        setPhrase(null);
        setPhraseLoading(false);
      });
    return () => {
      stale = true;
    };
  }, [
    requestedPhraseFile,
    files,
    signedIn,
    fetchUserPhraseFile,
    resourceCatalog,
  ]);

  // Load the named phrase sheet used by the first replacement pass.
  useEffect(() => {
    if (!requestedNamedPhraseFile) {
      setNamedPhrase(null);
      setNamedPhraseLoading(false);
      return;
    }
    let stale = false;
    setNamedPhraseLoading(true);
    const dropped = files.find((f) => f.name === requestedNamedPhraseFile);
    const source = dropped
      ? Promise.resolve(dropped)
      : signedIn && fetchUserPhraseFile
      ? fetchUserPhraseFile(requestedNamedPhraseFile).catch(() => null)
      : Promise.resolve(null);
    source
      .then((file) => (file ? parsePhraseFile(file, "name") : null))
      .then((parsed) => {
        if (!stale) {
          setNamedPhrase(
            parsed
              ? {
                  fileName: requestedNamedPhraseFile,
                  origin: dropped ? "dropped" : "resources",
                  table: parsed.phraseTable,
                  sourceLanguageCode: parsed.sourceLanguageCode,
                  availableLanguageCodes: parsed.availableLanguageCodes,
                }
              : null,
          );
          setNamedPhraseLoading(false);
        }
      })
      .catch(() => {
        if (!stale) {
          setNamedPhrase(null);
          setNamedPhraseLoading(false);
        }
      });
    return () => {
      stale = true;
    };
  }, [
    requestedNamedPhraseFile,
    files,
    signedIn,
    fetchUserPhraseFile,
    resourceCatalog,
  ]);

  // Live validation waits while phrase files are read, so symbols are
  // never reported as unresolvable merely because the read is still in
  // flight.
  useEffect(() => {
    setValidating(true);
    if (phraseLoading || namedPhraseLoading) return;
    const timer = setTimeout(() => {
      const {
        errors: nextAlerts,
        table: t,
        data,
      } = runValidation(stateToMatrix(table), phrase, namedPhrase);
      setAlerts(nextAlerts);
      setExpTable(t);
      setCheckedData(data);
      setValidating(false);
    }, 250);
    return () => clearTimeout(timer);
  }, [table, phrase, namedPhrase, phraseLoading, namedPhraseLoading]);

  const problemParams = useMemo(() => {
    const m = new Map<string, "error" | "warning">();
    for (const e of alerts)
      for (const p of e.parameters ?? []) {
        if (e.kind === "error") m.set(p, "error");
        else if (!m.has(p)) m.set(p, "warning");
      }
    return m;
  }, [alerts]);

  // The compiler's own resource discovery and missing-file checks, against
  // the pool a compile would have (EasyEyesResources + files dropped here).
  // Informational: what the compile will report, not a bar to compiling.
  const resourceReport = useMemo(
    () => checkResources(checkedData, expTable, resourceCatalog, files),
    [checkedData, expTable, resourceCatalog, files],
  );
  const needed = resourceReport.needed;

  const targetKinds = useMemo(
    () =>
      expTable?.params.includes("targetKind")
        ? expTable.effectiveValues("targetKind")
        : [],
    [expTable],
  );
  const targetTasks = useMemo(
    () =>
      expTable?.params.includes("targetTask")
        ? expTable.effectiveValues("targetTask")
        : [],
    [expTable],
  );

  const errorCount = alerts.filter((e) => e.kind === "error").length;
  const flashRows = (params: string[]) => {
    if (!params.length) return;
    if (flashTimer.current) clearTimeout(flashTimer.current);
    setFlash((old) => ({ params, gen: (old?.gen ?? 0) + 1 }));
    flashTimer.current = setTimeout(
      () => setFlash(null),
      FLASH_MS + Math.min(params.length, FLASH_STAGGER_CAP) * FLASH_STAGGER_MS,
    );
  };
  const jumpTo = (param: string) => {
    setSelectedParam(param);
    flashRows([param]);
  };

  const loadMatrix = (matrix: string[][]) => {
    const t = matrixToState(matrix);
    setTable(t);
    setSelectedParam(null);
    revealTable(t);
  };

  const openFile = async (file: File) => {
    loadMatrix(await fileToMatrix(file));
    setName(file.name.replace(/\.(csv|xlsx)$/i, ""));
  };

  // A past experiment's table, named after the experiment it came from. Its
  // compile makes a new experiment: the compiler picks a free name, exactly as
  // when the same table is dropped on the Compiler tab twice.
  const openPastExperiment = (past: { name: string; matrix: string[][] }) => {
    loadMatrix(past.matrix);
    setName(past.name);
  };

  const addParam = (rawName: string) =>
    setTable((t) => {
      // Super-matching params (questionAndAnswer@@) are added as the next
      // free numbered instance: questionAndAnswer01, 02, …
      let paramName = rawName;
      if (rawName.includes("@@")) {
        const base = rawName.slice(0, rawName.indexOf("@@"));
        const taken = new Set(t.rows.map((r) => r.name));
        for (let i = 1; i <= 99; i++) {
          const candidate = `${base}${String(i).padStart(2, "0")}`;
          if (!taken.has(candidate)) {
            paramName = candidate;
            break;
          }
        }
      }
      if (t.rows.some((r) => r.name === paramName && !r.name.startsWith("%")))
        return t;
      const idx = alphabeticalInsertIndex(t.rows, paramName);
      const row = {
        id: newId(),
        name: paramName,
        values: new Array<string>(t.conditionCount + 1).fill(""),
      };
      const rows = [...t.rows];
      rows.splice(idx, 0, row);
      setSelectedParam(paramName);
      return { ...t, rows };
    });

  // Commented (%-prefixed) rows are skipped by the compiler, so they don't
  // block re-adding the same parameter — that's the two-versions workflow.
  const existingNames = new Set(
    table.rows.filter((r) => !r.name.startsWith("%")).map((r) => r.name),
  );

  // The assistant (assistant/) reads the Studio through this: the live state
  // (via a ref, so a tool loop mid-turn sees the latest table) and the same
  // checks the sidebar shows — the compiler's validation plus the resource
  // report — run on whatever table it proposes. Its edits land in the grid
  // as they happen: every row touched lights up in a cascade and the grid
  // scrolls to the first.
  const focus =
    gridFocus && table.rows.some((r) => r.name === gridFocus.parameter)
      ? gridFocus
      : null;
  const latest = useRef({
    table,
    name,
    phrase,
    namedPhrase,
    resourceCatalog,
    folderKinds,
    resourcesSorting,
    files,
    signedIn,
    focus,
  });
  latest.current = {
    table,
    name,
    phrase,
    namedPhrase,
    resourceCatalog,
    folderKinds,
    resourcesSorting,
    files,
    signedIn,
    focus,
  };
  const assistantContext = (): AssistantContext => {
    const s = latest.current;
    return {
      table: s.table,
      name: s.name,
      signedIn: s.signedIn,
      resourceCatalog: s.resourceCatalog,
      folderKinds: s.folderKinds,
      resourcesSorting: s.resourcesSorting,
      droppedFileNames: s.files.map((f) => f.name),
      focus: s.focus,
      check: (t) => {
        const v = runValidation(stateToMatrix(t), s.phrase, s.namedPhrase);
        const r = checkResources(v.data, v.table, s.resourceCatalog, s.files);
        return { errors: v.errors, resourceErrors: r.errors, needed: r.needed };
      },
    };
  };
  const revealTable = (t: TableState) => {
    if (revealTimer.current) clearTimeout(revealTimer.current);
    setFlash(null);
    setReveal((old) => ({ gen: (old?.gen ?? 0) + 1 }));
    revealTimer.current = setTimeout(
      () => setReveal(null),
      revealDurationMs(t.rows.length, t.conditionCount),
    );
  };
  const applyAssistantTable = (
    t: TableState,
    changedParams: string[],
    revealAll = false,
  ) => {
    setTable(t);
    if (revealAll) {
      setSelectedParam(t.rows[0]?.name ?? null);
      revealTable(t);
      return;
    }
    // In grid order, so the cascade runs down the table.
    const order = new Map(t.rows.map((r, i) => [r.name, i]));
    const rows = changedParams
      .filter((p) => order.has(p))
      .sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
    if (rows.length) {
      setSelectedParam(rows[0]);
      flashRows(rows);
    }
  };

  return (
    <div className="ee-studio">
      <div className="app">
        <div className="studio-head">
          <span className="studio-title">
            EasyEyes <span className="ee-brand-studio">Studio</span>
            <span
              className="studio-beta"
              title="The Studio is in beta — the Compiler tab is unchanged"
            >
              beta
            </span>
          </span>
          {/* The assistant's button: AssistantPanel portals it in here. */}
          <span className="studio-head-actions" ref={setAssistantSlot} />
        </div>

        <div className="toolbar">
          <input
            className="experiment-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            title="Experiment name (used for exported files)"
            spellCheck={false}
          />
          <select
            className="toolbar-select"
            value=""
            onChange={(e) => {
              const v = e.target.value;
              if (v.startsWith("t:")) loadMatrix(TEMPLATES[v.slice(2)]());
              else if (v.startsWith("e:"))
                loadMatrix(parseCsvString(EXAMPLES[v.slice(2)]));
            }}
          >
            <option value="">New / open…</option>
            <optgroup label="Templates">
              {Object.keys(TEMPLATES).map((k) => (
                <option key={k} value={`t:${k}`}>
                  {k}
                </option>
              ))}
            </optgroup>
            <optgroup label="Example tables">
              {Object.keys(EXAMPLES).map((k) => (
                <option key={k} value={`e:${k}`}>
                  {k}
                </option>
              ))}
            </optgroup>
          </select>
          <button
            className="button-easyeyes button-grey"
            onClick={() => fileInputRef.current?.click()}
          >
            Open existing csv/xlsx
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.xlsx"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) openFile(f);
              e.target.value = "";
            }}
          />
          {pastExperiments && (
            <button
              className="button-easyeyes button-grey"
              onClick={() => setPastOpen(true)}
              title="Open the table of an experiment you compiled before"
            >
              Open past experiment…
            </button>
          )}
          <div className="toolbar-spacer" />
          <button
            className="button-easyeyes button-grey"
            onClick={() =>
              void exportXlsx(stateToMatrix(table), name, skippedCells(table))
            }
            title="Save the table as xlsx; skipped rows and columns keep their tint"
          >
            Export xlsx
          </button>
          <button
            className="button-easyeyes button-grey"
            disabled={downloading || !name.trim()}
            title={
              !name.trim()
                ? "Give the experiment a name"
                : signedIn && onDownloadSource
                ? `Download ${name.trim()}.raw.source.zip: the table plus every resource it names — the files uploaded here and those in your EasyEyesResources — ready to share or to drop on the Compiler tab`
                : `Download ${name.trim()}.raw.source.zip: the table plus the files uploaded here. Sign in on the Compiler tab to include the resources from your EasyEyesResources too`
            }
            onClick={async () => {
              setDownloading(true);
              try {
                const matrix = stateToMatrix(table);
                if (signedIn && onDownloadSource)
                  await onDownloadSource([
                    tableToCsvFile(matrix, name.trim()),
                    ...files,
                  ]);
                else await exportSourceZip(matrix, files, name.trim());
              } finally {
                setDownloading(false);
              }
            }}
          >
            {downloading ? "Downloading…" : "Download source"}
          </button>
          <button
            className="button-easyeyes button-orange button-preview"
            disabled={
              previewing ||
              compiling ||
              validating ||
              errorCount > 0 ||
              !signedIn ||
              !name.trim() ||
              !previewSupported()
            }
            title={
              !previewSupported()
                ? "Running locally needs a browser with service workers"
                : !signedIn
                ? "Sign in on the Compiler tab to run locally"
                : errorCount > 0
                ? "Fix the compiler errors first"
                : !name.trim()
                ? "Give the experiment a name"
                : "Run the experiment now in a new tab, served from this browser — nothing is uploaded to Pavlovia"
            }
            onClick={async () => {
              // Opened inside the click so the browser allows the tab.
              const placeholder = openPreviewPlaceholder();
              setPreviewing(true);
              try {
                await onPreview(
                  [tableToCsvFile(stateToMatrix(table), name.trim()), ...files],
                  placeholder,
                );
              } finally {
                setPreviewing(false);
              }
            }}
          >
            {previewing ? "Starting…" : "Run locally"}
          </button>
          <button
            className="button-easyeyes button-green button-compile"
            disabled={
              compiling ||
              previewing ||
              validating ||
              errorCount > 0 ||
              !signedIn ||
              !name.trim()
            }
            title={
              !signedIn
                ? "Sign in on the Compiler tab to compile"
                : errorCount > 0
                ? "Fix the compiler errors first"
                : !name.trim()
                ? "Give the experiment a name"
                : "Compile from the Studio: the same checks as the Compiler tab, but the experiment is uploaded as a thin repository — the shared EasyEyes runtime is loaded from a published, versioned copy instead of being copied into it."
            }
            onClick={async () => {
              setCompiling(true);
              try {
                await onCompile([
                  tableToCsvFile(stateToMatrix(table), name.trim()),
                  ...files,
                ]);
              } finally {
                setCompiling(false);
              }
            }}
          >
            {compiling ? "Compiling…" : "Compile"}
          </button>
        </div>

        <div className="workspace">
          <section className="editor">
            {/* Adding parameters: type a name, or browse the glossary by
                category. Sits above the grid so it is always at hand. */}
            <div className="add-row">
              <ParamAutocomplete
                existingNames={existingNames}
                onAdd={addParam}
              />
              <button
                className="button-easyeyes button-green"
                onClick={() => setCatalogOpen(true)}
              >
                Browse by category…
              </button>
            </div>
            <Grid
              table={table}
              problemParams={problemParams}
              selectedParam={selectedParam}
              flash={flash}
              reveal={reveal}
              onSelectParam={(n) => {
                setSelectedParam(n);
                setGridFocus({ parameter: n, column: null });
              }}
              onFocusCell={(n, valueIndex) =>
                setGridFocus({
                  parameter: n,
                  column: valueIndexToLetter(valueIndex),
                })
              }
              onRenameRow={(rowId, newName) =>
                setTable((t) => ({
                  ...t,
                  rows: t.rows.map((r) =>
                    r.id === rowId ? { ...r, name: newName } : r,
                  ),
                }))
              }
              onCellChange={(rowId, vi, v) =>
                setTable((t) => ({
                  ...t,
                  rows: t.rows.map((r) =>
                    r.id === rowId
                      ? {
                          ...r,
                          values: r.values.map((old, i) =>
                            i === vi ? v : old,
                          ),
                        }
                      : r,
                  ),
                }))
              }
              onDeleteRow={(rowId) =>
                setTable((t) => ({
                  ...t,
                  rows: t.rows.filter((r) => r.id !== rowId),
                }))
              }
              onAddCondition={() =>
                setTable((t) => ({
                  conditionCount: t.conditionCount + 1,
                  rows: t.rows.map((r) => ({
                    ...r,
                    values: [...r.values, ""],
                  })),
                }))
              }
              onDeleteCondition={(ci) =>
                setTable((t) => ({
                  conditionCount: t.conditionCount - 1,
                  rows: t.rows.map((r) => ({
                    ...r,
                    values: r.values.filter((_, i) => i !== ci + 1),
                  })),
                }))
              }
              onToggleCondition={(ci) =>
                setTable((t) => toggleConditionEnabled(t, ci))
              }
            />
          </section>

          <aside className="sidebar">
            {selectedParam !== null && (
              <GlossaryPanel
                paramName={selectedParam}
                onClose={() => setSelectedParam(null)}
              />
            )}
            <div className="problems">
              <div className="panel-title">Compiler checks</div>
              <AlertPanel alerts={alerts} onJump={jumpTo} />
            </div>
            <ResourcePanel
              needed={needed}
              compilerErrors={resourceReport.errors}
              onJump={jumpTo}
              phrase={phrase}
              files={files}
              resourceCatalog={resourceCatalog}
              folderKinds={folderKinds}
              onRetryResources={onRetryResources}
              signedIn={signedIn}
              onBrowseExisting={() => setExistingOpen(true)}
              onAddFiles={(newFiles) =>
                setFiles((old) => {
                  const names = new Set(old.map((f) => f.name));
                  return [
                    ...old,
                    ...newFiles.filter((f) => !names.has(f.name)),
                  ];
                })
              }
              onRemoveFile={(n) =>
                setFiles((old) => old.filter((f) => f.name !== n))
              }
            />
          </aside>
        </div>

        {catalogOpen && (
          <ParamCatalog
            existingNames={existingNames}
            targetKinds={targetKinds}
            targetTasks={targetTasks}
            onAdd={addParam}
            onClose={() => setCatalogOpen(false)}
          />
        )}

        {existingOpen && (
          <ExistingFilesModal
            resourceCatalog={resourceCatalog}
            folderKinds={folderKinds}
            onRetry={onRetryResources}
            needed={needed}
            onClose={() => setExistingOpen(false)}
          />
        )}

        {pastOpen && pastExperiments && (
          <PastExperimentsModal
            api={pastExperiments}
            onOpen={openPastExperiment}
            onClose={() => setPastOpen(false)}
          />
        )}

        <footer className="footnote">
          Validation runs the compiler's own checks in this page — glossary v
          {glossaryVersion()}, {parameterCount()} parameters. Exports are
          byte-compatible with the current upload pipeline.
        </footer>
      </div>

      <AssistantPanel
        signedIn={signedIn}
        triggerSlot={assistantSlot}
        focus={focus}
        getContext={assistantContext}
        applyTable={applyAssistantTable}
        applyName={(n) => setName(n)}
        focusParameter={jumpTo}
      />
    </div>
  );
}
