import React, { useState, useEffect, useRef, useCallback } from "react";
import Swal from "sweetalert2";
import {
  User,
  getDataFolderCsvLength,
  getProjectsPage,
} from "../../threshold/preprocess/gitlabUtils";
import { searchProjectsByName } from "../../threshold/preprocess/gitlabSearch";
import { ensureValidToken } from "../../threshold/preprocess/auth/ensureValidToken";
import { GitLabOAuthClient } from "../../threshold/preprocess/auth/gitlabOAuthClient";
import { getAuthConfig } from "../../threshold/preprocess/auth/config";
import { redirectToOauth2 } from "../../threshold/preprocess/user";

export type Project = {
  id: number;
  name: string;
  created_at: string;
};

export type DropdownProps = {
  projectList: Promise<Project[]> | Project[] | null;
  selected: Project | null;
  newExperimentProjectName?: string;
  setSelectedProject: (project: Project) => void;
  style?: React.CSSProperties;
  user?: User;
  // "field": on the Run page the picker is a gray button, "Select study:",
  // followed on the same line by the name and date of the study now shown,
  // as plain text. A click on the button opens the same list.
  variant?: "field";
};

const isExperiment = (project: Project): boolean =>
  project.name !== "EasyEyesResources";

const scientistTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const sessionStartedAt = new Date();

export const formatDateColumnHeader = (
  sessionDate: Date,
  timeZone: string,
): string => {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    timeZoneName: "longOffset",
  });
  const parts = formatter.formatToParts(sessionDate);
  const gmt = parts.find((part) => part.type === "timeZoneName")!.value;
  const offset = gmt === "GMT" ? "UTC+00:00" : gmt.replace("GMT", "UTC");
  return `Date (${timeZone}, ${offset})`;
};

const dateColumnHeader = formatDateColumnHeader(
  sessionStartedAt,
  scientistTimeZone,
);

const formatProjectDate = (dateStr: string): string =>
  new Date(dateStr).toLocaleString(undefined, {
    year: "2-digit",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: scientistTimeZone,
  });

const getButtonText = (
  selected: Project | null,
  newExperimentProjectName?: string,
): string => {
  const fallback = "Select compiled study";
  if (selected === null) return newExperimentProjectName || fallback;
  if (selected?.id) {
    return `${selected.name} (${formatProjectDate(selected.created_at)})`;
  }
  return fallback;
};

type CsvCountMap = Map<number, number | null>;
type CsvCountErrorTitleMap = Map<number, string>;
type SortKey = "name" | "csvCount" | "date";
type SortDirection = "asc" | "desc";
type PaginationState = "ready" | "loadingMore" | "refreshing" | "paused";

const MAX_CONCURRENT_CSV_COUNT_REQUESTS = 4;
const CSV_COUNT_INITIAL_RETRY_DELAY_MS = 1000;
const CSV_COUNT_MAX_RETRY_DELAY_MS = 30000;

const isRetryableCsvCountError = (error: unknown): boolean => {
  const { status } = error as { status?: number };
  const message = error instanceof Error ? error.message : "";
  if (
    status === 401 ||
    status === 403 ||
    status === 404 ||
    message.includes("AUTH_TOKEN") ||
    message === "Not authenticated"
  )
    return false;
  if (
    typeof status === "number" &&
    status >= 400 &&
    status < 500 &&
    status !== 408 &&
    status !== 429
  )
    return false;
  return true;
};

const csvCountErrorTitle = (error: unknown): string => {
  const { status } = error as { status?: number };
  const message = error instanceof Error ? error.message : "";
  if (status === 404) return "CSV file count unavailable; study data not found";
  if (status === 403) return "CSV file count unavailable; access denied";
  if (
    status === 401 ||
    message.includes("AUTH_TOKEN") ||
    message === "Not authenticated"
  )
    return "CSV file count unavailable; sign in again";
  return "CSV file count unavailable";
};

const sanitize = (str: string): string =>
  str.replace(/[<>"&]/g, (c) => `&#${c.charCodeAt(0)};`);

const EXPERIMENT_SPINNER_ROW = `<tr id="experiment-spinner-row"><td colspan="3" class="experiment-spinner-cell">
    <i class="bi bi-arrow-clockwise icon-spin"></i>
  </td></tr>`;

const CSV_COUNT_LOADING_HTML =
  '<span class="experiment-csv-loading" aria-label="Counting CSV files"><span></span><span></span><span></span></span>';

const csvCountDisplay = (
  count: number | null | undefined,
  errorTitle?: string,
) => {
  if (typeof count === "number") return { html: String(count), title: "" };
  if (count === null)
    return { html: "?", title: errorTitle ?? "CSV file count unavailable" };
  return { html: CSV_COUNT_LOADING_HTML, title: "Counting CSV files" };
};

// selectedId: the study that is selected now, if any. Its row is marked.
const buildTableRows = (
  projects: Project[],
  selectedId: number | undefined,
  csvCounts: CsvCountMap,
  csvCountErrorTitles: CsvCountErrorTitleMap,
  showSpinner = false,
): string => {
  const rows = projects
    .map((proj) => {
      const projectDate = formatProjectDate(proj.created_at);
      const projectName = sanitize(proj.name);
      const projectId = proj.id.toString();
      const isCurrent = selectedId !== undefined && proj.id === selectedId;
      const rowClass = isCurrent
        ? "experiment-row experiment-row-current"
        : "experiment-row";
      const mark = isCurrent
        ? `<i class="bi bi-check2 experiment-current-mark" aria-hidden="true"></i>`
        : "";
      const csvCount = csvCounts.get(proj.id);
      const { html: csvCountHtml, title: csvCountTitle } = csvCountDisplay(
        csvCount,
        csvCountErrorTitles.get(proj.id),
      );
      const csvCountClass =
        csvCount === null ? " experiment-csv-count-unavailable" : "";
      return `<tr data-project-id="${projectId}" class="${rowClass}"${
        isCurrent ? ` aria-current="true"` : ""
      }>
                <td class="experiment-name-cell">${mark}${projectName}</td>
                <td class="experiment-csv-count-cell${csvCountClass}"${
                  csvCountTitle ? ` title="${csvCountTitle}"` : ""
                }>${csvCountHtml}</td>
                <td class="experiment-date-cell">${projectDate}</td>
              </tr>`;
    })
    .join("");

  if (!projects.length)
    return showSpinner
      ? EXPERIMENT_SPINNER_ROW
      : `<tr><td colspan="3" class="experiment-empty-cell">No studies found.</td></tr>`;
  return rows + (showSpinner ? EXPERIMENT_SPINNER_ROW : "");
};

const buildModalHTML = (
  projects: Project[],
  selectedId: number | undefined,
  csvCounts: CsvCountMap,
  csvCountErrorTitles: CsvCountErrorTitleMap,
): string => {
  const rows = buildTableRows(
    projects,
    selectedId,
    csvCounts,
    csvCountErrorTitles,
  );

  return `
    <div class="experiment-modal-container">
      <div class="experiment-modal-toolbar">
        <input type="text" id="experiment-search" class="swal2-input experiment-search-input" placeholder="Search studies …" aria-label="Search studies" />
        <button type="button" id="experiment-refresh-btn" class="experiment-refresh-btn">Refresh</button>
        <label class="experiment-csv-filter" for="experiment-csv-min">
          Require at least
          <input type="number" id="experiment-csv-min" class="experiment-csv-min-input" min="0" step="1" value="0" aria-label="Minimum number of CSV files" />
          CSV file.
        </label>
      </div>
      <div class="experiment-table-container">
        <table class="experiment-table">
          <thead><tr>
            <th data-sort-column="name" aria-sort="none"><button type="button" class="experiment-sort-button" data-sort-key="name">Study name<span class="experiment-sort-indicator" aria-hidden="true"></span></button></th>
            <th data-sort-column="csvCount" aria-sort="none"><button type="button" class="experiment-sort-button" data-sort-key="csvCount"># of CSV files<span class="experiment-sort-indicator" aria-hidden="true"></span></button></th>
            <th data-sort-column="date" aria-sort="descending"><button type="button" class="experiment-sort-button" data-sort-key="date">${dateColumnHeader}<span class="experiment-sort-indicator" aria-hidden="true">▼</span></button></th>
          </tr></thead>
          <tbody id="experiment-table-body">${rows}</tbody>
        </table>
      </div>
    </div>`;
};

type PaginationOptions = {
  loadMore: () => Promise<{ projects: Project[]; hasMore: boolean }>;
  hasMore: boolean;
  onReset: () => void;
};

const openModal = (
  list: Project[],
  onSelect: (proj: Project) => void,
  onRefresh: () => Promise<Project[]>,
  pagination?: PaginationOptions,
  user?: User,
  selectedId?: number,
) => {
  const csvCounts: CsvCountMap = new Map();
  const csvCountErrorTitles: CsvCountErrorTitleMap = new Map();
  const { clientId, redirectUri } = getAuthConfig();
  let csvCountClient = GitLabOAuthClient.loadFromStorage(clientId, redirectUri);
  let modalDisposed = false;
  let cleanupModal = () => {};

  void Swal.fire({
    title: "Select a study",
    width: "800px",
    showConfirmButton: true,
    confirmButtonText: "Close",
    confirmButtonColor: "#019267",
    customClass: {
      htmlContainer: "experiment-modal-html-container",
      popup: "experiment-modal-popup",
    },
    html: buildModalHTML(list, selectedId, csvCounts, csvCountErrorTitles),
    didOpen: () => {
      const searchInput = document.getElementById(
        "experiment-search",
      ) as HTMLInputElement;
      const tableBody = document.getElementById("experiment-table-body")!;
      const table = tableBody.closest("table")!;
      const tableContainer = document.querySelector(
        ".experiment-table-container",
      ) as HTMLElement;
      const refreshBtn = document.getElementById(
        "experiment-refresh-btn",
      ) as HTMLButtonElement;
      const minimumInput = document.getElementById(
        "experiment-csv-min",
      ) as HTMLInputElement;

      let loadedProjects = list.filter(isExperiment);
      let searchResults: Project[] = [];
      let searchActive = false;
      let searching = false;
      let searchSequence = 0;
      let localQuery = "";
      let debounceTimer: ReturnType<typeof setTimeout> | null = null;

      let sortKey: SortKey = "date";
      let sortDirection: SortDirection = "desc";
      let minimumCsvFiles = 0;

      // Only confirmed counts satisfy a positive minimum.
      const countQueue: Project[] = [];
      const requestedCounts = new Set<number>();
      const countAttempts = new Map<number, number>();
      let activeCountRequests = 0;
      let countGeneration = 0;

      let paginationHasMore = pagination?.hasMore ?? false;
      let paginationGeneration = 0;
      let paginationState: PaginationState = "ready";
      let autoLoadScheduled = false;

      const compareNames = (a: Project, b: Project) =>
        a.name.localeCompare(b.name, undefined, {
          numeric: true,
          sensitivity: "base",
        });

      const compareProjects = (a: Project, b: Project): number => {
        const direction = sortDirection === "asc" ? 1 : -1;
        if (sortKey === "csvCount") {
          const aCount = csvCounts.get(a.id);
          const bCount = csvCounts.get(b.id);
          if (typeof aCount === "number" && typeof bCount === "number")
            return direction * (aCount - bCount) || compareNames(a, b);
          // Pending and unavailable counts remain at the end in either
          // direction, rather than being mistaken for zero.
          if (typeof aCount === "number") return -1;
          if (typeof bCount === "number") return 1;
          return compareNames(a, b);
        }

        let comparison: number;
        if (sortKey === "name") comparison = compareNames(a, b);
        else comparison = Date.parse(a.created_at) - Date.parse(b.created_at);
        return direction * comparison || compareNames(a, b);
      };

      const meetsCsvMinimum = (project: Project): boolean => {
        const count = csvCounts.get(project.id);
        if (typeof count !== "number") return minimumCsvFiles === 0;
        return count >= minimumCsvFiles;
      };

      const visibleProjects = (): Project[] => {
        const source = searchActive ? searchResults : loadedProjects;
        return source.filter(meetsCsvMinimum).slice().sort(compareProjects);
      };

      function applyLocalRowFilter() {
        if (user) return;
        tableBody.querySelectorAll(".experiment-row").forEach((row) => {
          const name = row
            .querySelector(".experiment-name-cell")!
            .textContent!.toLowerCase();
          const date = row
            .querySelector(".experiment-date-cell")!
            .textContent!.toLowerCase();
          (row as HTMLElement).style.display =
            !localQuery ||
            name.includes(localQuery) ||
            date.includes(localQuery)
              ? ""
              : "none";
        });
      }

      function updateSortHeadings() {
        table
          .querySelectorAll<HTMLElement>("th[data-sort-column]")
          .forEach((heading) => {
            const indicator = heading.querySelector(
              ".experiment-sort-indicator",
            )!;
            if (heading.dataset.sortColumn !== sortKey) {
              heading.setAttribute("aria-sort", "none");
              indicator.textContent = "";
              return;
            }
            heading.setAttribute(
              "aria-sort",
              sortDirection === "asc" ? "ascending" : "descending",
            );
            indicator.textContent = sortDirection === "asc" ? "▲" : "▼";
          });
      }

      function render() {
        if (modalDisposed) return;
        const scrollTop = tableContainer.scrollTop;
        tableBody.innerHTML = buildTableRows(
          visibleProjects(),
          selectedId,
          csvCounts,
          csvCountErrorTitles,
          searching || (!searchActive && paginationState === "loadingMore"),
        );
        tableContainer.scrollTop = scrollTop;
        applyLocalRowFilter();
        updateSortHeadings();
        scheduleAutoLoad();
      }

      function updateCsvCountRow(project: Project) {
        const row = tableBody.querySelector<HTMLElement>(
          `[data-project-id="${project.id}"]`,
        );
        if (!row) {
          render();
          return;
        }
        const count = csvCounts.get(project.id);
        if (sortKey === "csvCount") {
          render();
          return;
        }
        if (!meetsCsvMinimum(project)) {
          row.remove();
          if (!tableBody.querySelector(".experiment-row")) render();
          else scheduleAutoLoad();
          return;
        }
        const cell = row.querySelector<HTMLElement>(
          ".experiment-csv-count-cell",
        )!;
        const display = csvCountDisplay(
          count,
          csvCountErrorTitles.get(project.id),
        );
        cell.classList.toggle(
          "experiment-csv-count-unavailable",
          count === null,
        );
        cell.innerHTML = display.html;
        if (display.title) cell.title = display.title;
        else cell.removeAttribute("title");
      }

      function setLoadingMoreSpinner(show: boolean) {
        document.getElementById("experiment-spinner-row")?.remove();
        if (show)
          tableBody.insertAdjacentHTML("beforeend", EXPERIMENT_SPINNER_ROW);
      }

      function drainCsvCountQueue() {
        while (
          !modalDisposed &&
          activeCountRequests < MAX_CONCURRENT_CSV_COUNT_REQUESTS &&
          countQueue.length
        ) {
          const project = countQueue.shift()!;
          const generation = countGeneration;
          activeCountRequests++;
          void getDataFolderCsvLength(user!, project, {
            throwOnError: true,
            client: csvCountClient,
          })
            .then((result) => {
              if (modalDisposed || generation !== countGeneration) return;
              if (!Array.isArray(result))
                throw new Error("Invalid CSV count response");
              const count = Number(result[0]);
              if (!Number.isFinite(count) || count < 0)
                throw new Error("Invalid CSV count response");
              csvCounts.set(project.id, count);
              csvCountErrorTitles.delete(project.id);
            })
            .catch((error) => {
              if (modalDisposed || generation !== countGeneration) return;
              const attempt = countAttempts.get(project.id) ?? 1;
              if (isRetryableCsvCountError(error)) {
                csvCountErrorTitles.delete(project.id);
                countAttempts.set(project.id, attempt + 1);
                const delay = Math.min(
                  CSV_COUNT_INITIAL_RETRY_DELAY_MS * 2 ** (attempt - 1),
                  CSV_COUNT_MAX_RETRY_DELAY_MS,
                );
                setTimeout(() => {
                  if (modalDisposed || generation !== countGeneration) return;
                  countQueue.push(project);
                  drainCsvCountQueue();
                }, delay);
                return;
              }
              csvCountErrorTitles.set(project.id, csvCountErrorTitle(error));
              csvCounts.set(project.id, null);
            })
            .finally(() => {
              activeCountRequests--;
              if (!modalDisposed && generation === countGeneration)
                updateCsvCountRow(project);
              drainCsvCountQueue();
            });
        }
      }

      function requestCsvCounts(projects: Project[]) {
        for (const project of projects) {
          if (requestedCounts.has(project.id)) continue;
          requestedCounts.add(project.id);
          if (!user) {
            csvCountErrorTitles.set(
              project.id,
              "CSV file count unavailable; sign in again",
            );
            csvCounts.set(project.id, null);
          } else {
            countAttempts.set(project.id, 1);
            countQueue.push(project);
          }
        }
        drainCsvCountQueue();
      }

      async function loadMore() {
        if (
          !pagination ||
          modalDisposed ||
          paginationState !== "ready" ||
          !paginationHasMore ||
          searchActive
        )
          return;
        const generation = paginationGeneration;
        paginationState = "loadingMore";
        setLoadingMoreSpinner(true);
        try {
          const { projects, hasMore } = await pagination.loadMore();
          if (modalDisposed || generation !== paginationGeneration) return;
          paginationHasMore = hasMore;
          const seen = new Set(loadedProjects.map((project) => project.id));
          const additions = projects.filter(
            (project) => isExperiment(project) && !seen.has(project.id),
          );
          loadedProjects = [...loadedProjects, ...additions];
          if (additions.length && !searchActive) {
            if (sortKey === "date" && sortDirection === "desc") {
              tableBody
                .querySelector(".experiment-empty-cell")
                ?.closest("tr")
                ?.remove();
              const rows = additions
                .filter(meetsCsvMinimum)
                .sort(compareProjects);
              if (rows.length)
                tableBody.insertAdjacentHTML(
                  "beforeend",
                  buildTableRows(
                    rows,
                    selectedId,
                    csvCounts,
                    csvCountErrorTitles,
                  ),
                );
              applyLocalRowFilter();
            } else {
              render();
            }
          }
          requestCsvCounts(additions);
        } catch {
          // A short filtered table would otherwise retry automatically forever.
          if (!modalDisposed && generation === paginationGeneration)
            paginationState = "paused";
        } finally {
          if (!modalDisposed && generation === paginationGeneration) {
            if (paginationState === "loadingMore") paginationState = "ready";
            if (searchActive) render();
            else {
              setLoadingMoreSpinner(false);
              scheduleAutoLoad();
            }
          }
        }
      }

      function scheduleAutoLoad() {
        if (
          !pagination ||
          autoLoadScheduled ||
          modalDisposed ||
          paginationState !== "ready" ||
          !paginationHasMore ||
          searchActive
        )
          return;
        autoLoadScheduled = true;
        setTimeout(() => {
          autoLoadScheduled = false;
          if (
            !modalDisposed &&
            paginationState === "ready" &&
            paginationHasMore &&
            !searchActive &&
            tableContainer.clientHeight > 0 &&
            tableContainer.scrollHeight <= tableContainer.clientHeight + 1
          )
            void loadMore();
        }, 0);
      }

      tableBody.addEventListener("click", (event) => {
        if (!(event.target instanceof Element)) return;
        const row = event.target.closest(".experiment-row");
        if (!row) return;
        const id = row.getAttribute("data-project-id");
        const displayedProjects = searchActive ? searchResults : loadedProjects;
        const project = displayedProjects.find(
          (candidate) => candidate.id.toString() === id,
        );
        if (project) {
          modalDisposed = true;
          if (debounceTimer !== null) clearTimeout(debounceTimer);
          Swal.close();
          onSelect(project);
        }
      });

      table
        .querySelectorAll<HTMLButtonElement>("[data-sort-key]")
        .forEach((button) => {
          button.addEventListener("click", () => {
            const key = button.dataset.sortKey as SortKey;
            if (sortKey === key)
              sortDirection = sortDirection === "asc" ? "desc" : "asc";
            else {
              sortKey = key;
              sortDirection = "asc";
            }
            render();
          });
        });

      minimumInput.addEventListener("input", () => {
        if (minimumInput.validity.badInput) {
          minimumInput.value = String(minimumCsvFiles);
          return;
        }
        if (minimumInput.value === "") {
          // An empty field imposes no minimum while the scientist types.
          minimumCsvFiles = 0;
        } else {
          const value = Number(minimumInput.value);
          if (!Number.isInteger(value) || value < 0) {
            minimumInput.value = String(minimumCsvFiles);
            return;
          }
          minimumCsvFiles = value;
        }
        render();
      });
      minimumInput.addEventListener("blur", () => {
        if (minimumInput.value === "") minimumInput.value = "0";
      });

      tableContainer.addEventListener("scroll", () => {
        if (
          (paginationState !== "ready" && paginationState !== "paused") ||
          !paginationHasMore ||
          searchActive
        )
          return;
        const distFromBottom =
          tableContainer.scrollHeight -
          tableContainer.scrollTop -
          tableContainer.clientHeight;
        if (distFromBottom < 200) {
          paginationState = "ready";
          void loadMore();
        }
      });

      searchInput.addEventListener("input", () => {
        const term = searchInput.value;
        if (!user) {
          localQuery = term.toLowerCase();
          applyLocalRowFilter();
          return;
        }

        localQuery = "";
        if (debounceTimer !== null) clearTimeout(debounceTimer);
        const sequence = ++searchSequence;
        if (!term) {
          searchActive = false;
          searching = false;
          searchResults = [];
          render();
          return;
        }

        searchActive = true;
        searching = true;
        searchResults = [];
        render();
        debounceTimer = setTimeout(async () => {
          try {
            const results = await searchProjectsByName(user, term);
            if (modalDisposed || sequence !== searchSequence) return;
            searchResults = results.filter(isExperiment);
            requestCsvCounts(searchResults);
          } catch {
            if (!modalDisposed && sequence === searchSequence)
              searchResults = [];
          } finally {
            if (!modalDisposed && sequence === searchSequence) {
              searching = false;
              render();
            }
          }
        }, 300);
      });

      refreshBtn.addEventListener("click", async () => {
        refreshBtn.disabled = true;
        refreshBtn.innerHTML =
          '<i class="bi bi-arrow-clockwise icon-spin"></i>';
        if (debounceTimer !== null) clearTimeout(debounceTimer);
        searchSequence++;
        searchActive = false;
        searching = false;
        searchResults = [];
        localQuery = "";
        searchInput.value = "";

        // Refresh both the study list and its now-possibly-stale CSV counts.
        countGeneration++;
        csvCounts.clear();
        countQueue.length = 0;
        requestedCounts.clear();
        countAttempts.clear();
        csvCountErrorTitles.clear();
        paginationGeneration++;
        paginationState = "refreshing";

        try {
          const freshList = await onRefresh();
          if (modalDisposed) return;
          csvCountClient = GitLabOAuthClient.loadFromStorage(
            clientId,
            redirectUri,
          );
          loadedProjects = freshList.filter(isExperiment);
          requestCsvCounts(loadedProjects);
        } finally {
          if (!modalDisposed) {
            if (pagination) {
              pagination.onReset();
              paginationHasMore = pagination.hasMore;
            }
            paginationState = "ready";
            refreshBtn.innerHTML = "Refresh";
            refreshBtn.disabled = false;
            render();
          }
        }
      });

      cleanupModal = () => {
        modalDisposed = true;
        if (debounceTimer !== null) clearTimeout(debounceTimer);
      };
      requestCsvCounts(loadedProjects);
      render();
      searchInput.focus();
    },
    willClose: () => cleanupModal(),
  });
};

export const Dropdown = ({
  projectList,
  selected,
  newExperimentProjectName,
  setSelectedProject,
  style,
  user,
  variant,
}: DropdownProps) => {
  const [resolvedList, setResolvedList] = useState<Project[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const lastPromiseRef = useRef<Promise<Project[]> | Project[] | null>(null);

  useEffect(() => {
    if (projectList === lastPromiseRef.current) return;
    lastPromiseRef.current = projectList ?? null;

    if (!projectList) {
      setResolvedList([]);
      return;
    }

    const asPromise = projectList as Promise<Project[]>;
    if (typeof asPromise.then === "function") {
      setIsLoading(true);
      asPromise
        .then((resolved) => setResolvedList(resolved ?? []))
        .catch(() => setResolvedList([]))
        .finally(() => setIsLoading(false));
    } else {
      setResolvedList(Array.isArray(projectList) ? projectList : []);
    }
  }, [projectList]);

  const fetchFreshList = useCallback(async (): Promise<Project[]> => {
    if (!user?.initProjectList) return resolvedList.filter(isExperiment);
    setIsLoading(true);
    try {
      await user.initProjectList(true);
      const freshList = (await user.projectList) ?? [];
      const experiments = freshList.filter(isExperiment);
      setResolvedList(experiments);
      return experiments;
    } catch {
      return resolvedList.filter(isExperiment);
    } finally {
      setIsLoading(false);
    }
  }, [user, resolvedList]);

  // Stable ref so the BroadcastChannel handler always calls the latest fetchFreshList
  // without needing to re-create the channel on every resolvedList change
  const fetchFreshListRef = useRef(fetchFreshList);
  useEffect(() => {
    fetchFreshListRef.current = fetchFreshList;
  }, [fetchFreshList]);

  // Refresh the list when another tab compiles a new experiment
  useEffect(() => {
    if (!user?.initProjectList) return;
    const channel = new BroadcastChannel("easyeyes_experiments");
    channel.onmessage = (e) => {
      if (e.data?.type === "experiments:updated")
        void fetchFreshListRef.current();
    };
    return () => channel.close();
  }, [user]);

  const handleClick = useCallback(async () => {
    if (!(await ensureValidToken(redirectToOauth2))) return;
    const experiments = resolvedList.filter(isExperiment);
    const totalPages = user?.totalProjectPages ?? 1;
    let nextPage = 2;
    let pageRequestGeneration = 0;
    openModal(
      experiments,
      (proj) => {
        if (!(selected && selected.id === proj.id)) setSelectedProject(proj);
      },
      fetchFreshList,
      totalPages > 1
        ? {
            loadMore: async () => {
              const generation = pageRequestGeneration;
              const requestedPage = nextPage;
              const projects = await getProjectsPage(user!, requestedPage);
              // A request that finishes after Refresh must not advance the
              // newly reset cursor and skip page 2.
              if (generation === pageRequestGeneration)
                nextPage = requestedPage + 1;
              return {
                projects,
                hasMore: requestedPage < totalPages,
              };
            },
            hasMore: true,
            onReset: () => {
              nextPage = 2;
              pageRequestGeneration++;
            },
          }
        : undefined,
      user,
      selected?.id,
    );
  }, [resolvedList, fetchFreshList, selected, setSelectedProject, user]);

  const isField = variant === "field";
  // The study now shown: its name, or the name of the one just compiled.
  const fieldName = selected?.id
    ? selected.name
    : selected === null
    ? newExperimentProjectName || ""
    : "";
  const wrapperClass = isField
    ? "history-dropdown-wrapper history-dropdown-wrapper-field"
    : selected
    ? "history-dropdown-wrapper history-dropdown-wrapper-fit-content"
    : "history-dropdown-wrapper history-dropdown-wrapper-fixed";

  return (
    <div
      className={wrapperClass}
      style={isLoading ? { pointerEvents: "none", userSelect: "none" } : {}}
    >
      <button
        className={`history-dropdown${
          isField ? " history-dropdown-field" : ""
        }`}
        onClick={isLoading ? undefined : handleClick}
        disabled={isLoading}
        aria-haspopup={isField ? "dialog" : undefined}
        style={{
          ...(isField ? {} : style),
          ...(isLoading ? { pointerEvents: "none", cursor: "default" } : {}),
        }}
      >
        {isLoading ? (
          <i
            className="bi bi-arrow-repeat icon-spin"
            style={{ color: "white" }}
          />
        ) : isField ? (
          "Select study:"
        ) : (
          getButtonText(selected, newExperimentProjectName)
        )}
      </button>
      {/* On the Run page: the study now shown, as plain text after the
          button. */}
      {isField && fieldName && (
        <span className="study-picker-text">
          <span className="study-picker-name">{fieldName}</span>
          {selected?.id && (
            <span className="study-picker-date">
              {formatProjectDate(selected.created_at)}
            </span>
          )}
        </span>
      )}
    </div>
  );
};
