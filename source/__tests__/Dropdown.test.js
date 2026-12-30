jest.mock("sweetalert2", () => ({
  __esModule: true,
  default: {
    fire: jest.fn(),
    close: jest.fn(),
  },
}));

jest.mock("../../threshold/preprocess/auth/ensureValidToken", () => ({
  ensureValidToken: jest.fn().mockResolvedValue(true),
}));

jest.mock("../../threshold/preprocess/auth/gitlabOAuthClient", () => ({
  GitLabOAuthClient: {
    loadFromStorage: jest.fn().mockImplementation(() => ({})),
  },
}));

jest.mock("../../threshold/preprocess/user", () => ({
  redirectToOauth2: jest.fn(),
}));

jest.mock("../../threshold/preprocess/gitlabUtils", () => ({
  getDataFolderCsvLength: jest.fn().mockResolvedValue([1, false]),
  getProjectsPage: jest.fn(),
}));

jest.mock("../../threshold/preprocess/gitlabSearch", () => ({
  searchProjectsByName: jest.fn(),
}));

import React from "react";
import { render, waitFor, fireEvent, act } from "@testing-library/react";
import { Dropdown, formatDateColumnHeader } from "../components/Dropdown";
import Swal from "sweetalert2";
import {
  getDataFolderCsvLength,
  getProjectsPage,
} from "../../threshold/preprocess/gitlabUtils";
import { searchProjectsByName } from "../../threshold/preprocess/gitlabSearch";

// jsdom does not ship BroadcastChannel
global.BroadcastChannel = jest.fn(() => ({
  onmessage: null,
  close: jest.fn(),
}));

const PAGE_1 = [
  { id: 1, name: "Experiment A", created_at: "2024-01-01T00:00:00Z" },
  { id: 2, name: "Experiment B", created_at: "2024-01-02T00:00:00Z" },
];

const PAGE_2 = [
  { id: 10, name: "Page2 Experiment X", created_at: "2024-02-01T00:00:00Z" },
];

/** Captures opts from Swal.fire, inserts the HTML, and calls didOpen immediately. */
function mockSwalOpen() {
  let capturedOpts = null;
  Swal.fire.mockImplementation((opts) => {
    capturedOpts = opts;
    const wrapper = document.createElement("div");
    wrapper.innerHTML = opts.html;
    document.body.appendChild(wrapper);
    opts.didOpen?.();
    return Promise.resolve({ isConfirmed: false, isDismissed: false });
  });
  return () => capturedOpts;
}

/** Simulates a scroll event that is within 200px of the bottom. */
function scrollNearBottom(container) {
  Object.defineProperty(container, "scrollHeight", {
    configurable: true,
    get: () => 1000,
  });
  Object.defineProperty(container, "clientHeight", {
    configurable: true,
    get: () => 400,
  });
  container.scrollTop = 450; // 1000 - 450 - 400 = 150 < 200
  fireEvent.scroll(container);
}

function makeUser(totalProjectPages = 2) {
  return {
    initProjectList: jest.fn().mockResolvedValue(true),
    projectList: Promise.resolve(PAGE_1),
    totalProjectPages,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  getDataFolderCsvLength.mockResolvedValue([1, false]);
  document.body.innerHTML = "";
  mockSwalOpen();
});

afterEach(() => {
  jest.useRealTimers();
});

describe("Dropdown – search filtering", () => {
  it("hides rows that do not match the search term (client-side filter, no user)", async () => {
    const { container } = render(
      <Dropdown
        projectList={PAGE_1}
        selected={null}
        setSelectedProject={jest.fn()}
      />,
    );

    await act(async () => {
      fireEvent.click(container.querySelector("button"));
    });
    await waitFor(() => expect(Swal.fire).toHaveBeenCalledTimes(1));

    const searchInput = document.getElementById("experiment-search");
    await act(async () => {
      fireEvent.input(searchInput, { target: { value: "Experiment A" } });
    });

    const rowA = document.querySelector("[data-project-id='1']");
    const rowB = document.querySelector("[data-project-id='2']");
    expect(rowA.style.display).not.toBe("none");
    expect(rowB.style.display).toBe("none");
  });

  it("restores hidden rows when the client-side search is cleared", async () => {
    const { container } = render(
      <Dropdown
        projectList={PAGE_1}
        selected={null}
        setSelectedProject={jest.fn()}
      />,
    );

    await act(async () => {
      fireEvent.click(container.querySelector("button"));
    });
    await waitFor(() => expect(Swal.fire).toHaveBeenCalledTimes(1));

    const searchInput = document.getElementById("experiment-search");
    fireEvent.input(searchInput, { target: { value: "Experiment A" } });
    const rowB = document.querySelector("[data-project-id='2']");
    expect(rowB.style.display).toBe("none");

    fireEvent.input(searchInput, { target: { value: "" } });
    expect(rowB.style.display).not.toBe("none");
  });

  it("calls searchProjectsByName (not client-side filter) when user is provided", async () => {
    jest.useFakeTimers();
    searchProjectsByName.mockResolvedValue([
      { id: 99, name: "API Result", created_at: "2024-01-01T00:00:00Z" },
    ]);

    const user = makeUser(1);
    const { container } = render(
      <Dropdown
        projectList={PAGE_1}
        selected={null}
        setSelectedProject={jest.fn()}
        user={user}
      />,
    );

    await act(async () => {
      fireEvent.click(container.querySelector("button"));
    });
    await waitFor(() => expect(Swal.fire).toHaveBeenCalledTimes(1));

    const searchInput = document.getElementById("experiment-search");
    fireEvent.input(searchInput, { target: { value: "API" } });

    await act(async () => {
      jest.advanceTimersByTime(300);
    });

    await waitFor(() =>
      expect(searchProjectsByName).toHaveBeenCalledWith(user, "API"),
    );
    jest.useRealTimers();
  });
});

describe("Dropdown – infinite scroll", () => {
  it("shows a spinner row while the next page is loading, then removes it", async () => {
    let resolveLoad;
    const pendingLoad = new Promise((res) => {
      resolveLoad = res;
    });
    getProjectsPage.mockReturnValueOnce(pendingLoad);

    const user = makeUser(2);
    const { container } = render(
      <Dropdown
        projectList={user.projectList}
        selected={null}
        setSelectedProject={jest.fn()}
        user={user}
      />,
    );

    await waitFor(() =>
      expect(container.querySelector("button")).not.toBeDisabled(),
    );
    await act(async () => {
      fireEvent.click(container.querySelector("button"));
    });
    await waitFor(() => expect(Swal.fire).toHaveBeenCalledTimes(1));

    const tableContainer = document.querySelector(
      ".experiment-table-container",
    );
    await act(async () => {
      scrollNearBottom(tableContainer);
    });

    // Spinner must appear before the promise resolves
    await waitFor(() =>
      expect(
        document.getElementById("experiment-spinner-row"),
      ).toBeInTheDocument(),
    );

    // Resolve the load and confirm spinner disappears, rows appear
    await act(async () => {
      resolveLoad(PAGE_2);
    });

    await waitFor(() =>
      expect(
        document.getElementById("experiment-spinner-row"),
      ).not.toBeInTheDocument(),
    );
    await waitFor(() =>
      expect(
        document.querySelector("[data-project-id='10']"),
      ).toBeInTheDocument(),
    );
  });

  it("does not fetch again after hasMore becomes false", async () => {
    // totalProjectPages = 2, so after loading page 2 there are no more pages
    getProjectsPage.mockResolvedValue(PAGE_2);

    const user = makeUser(2);
    const { container } = render(
      <Dropdown
        projectList={user.projectList}
        selected={null}
        setSelectedProject={jest.fn()}
        user={user}
      />,
    );

    await waitFor(() =>
      expect(container.querySelector("button")).not.toBeDisabled(),
    );
    await act(async () => {
      fireEvent.click(container.querySelector("button"));
    });
    await waitFor(() => expect(Swal.fire).toHaveBeenCalledTimes(1));

    const tableContainer = document.querySelector(
      ".experiment-table-container",
    );

    // First scroll – loads page 2, exhausts pages
    await act(async () => {
      scrollNearBottom(tableContainer);
    });
    await waitFor(() => expect(getProjectsPage).toHaveBeenCalledTimes(1));

    // Second scroll – should NOT trigger another fetch
    await act(async () => {
      fireEvent.scroll(tableContainer);
    });

    expect(getProjectsPage).toHaveBeenCalledTimes(1);
  });

  it("Refresh button resets pagination so the next scroll loads page 2 again", async () => {
    getProjectsPage.mockResolvedValue(PAGE_2);
    let resolveRefresh;
    const user = makeUser(2);
    user.initProjectList = jest.fn().mockImplementation(() => {
      user.projectList = new Promise((res) => {
        resolveRefresh = res;
      });
      return Promise.resolve(true);
    });

    const { container } = render(
      <Dropdown
        projectList={Promise.resolve(PAGE_1)}
        selected={null}
        setSelectedProject={jest.fn()}
        user={user}
      />,
    );

    await waitFor(() =>
      expect(container.querySelector("button")).not.toBeDisabled(),
    );
    await act(async () => {
      fireEvent.click(container.querySelector("button"));
    });
    await waitFor(() => expect(Swal.fire).toHaveBeenCalledTimes(1));

    const tableContainer = document.querySelector(
      ".experiment-table-container",
    );

    // Load page 2 (exhausts pages, hasMore → false); wait for rows to confirm loadMore completed
    await act(async () => {
      scrollNearBottom(tableContainer);
    });
    await waitFor(() =>
      expect(
        document.querySelector("[data-project-id='10']"),
      ).toBeInTheDocument(),
    );

    // Click Refresh
    const refreshBtn = document.getElementById("experiment-refresh-btn");
    await act(async () => {
      fireEvent.click(refreshBtn);
      resolveRefresh(PAGE_1);
    });

    // Scroll again – pagination must have reset so page 2 is fetched once more
    await act(async () => {
      scrollNearBottom(tableContainer);
    });
    await waitFor(() => expect(getProjectsPage).toHaveBeenCalledTimes(2));
    expect(getProjectsPage).toHaveBeenNthCalledWith(2, user, 2);
  });

  it("Refresh button clears search input and resets isSearchActive so the next scroll loads page 2", async () => {
    jest.useFakeTimers();
    searchProjectsByName.mockResolvedValue([]);
    getProjectsPage.mockResolvedValue(PAGE_2);

    let resolveRefresh;
    const user = makeUser(2);
    user.initProjectList = jest.fn().mockImplementation(() => {
      user.projectList = new Promise((res) => {
        resolveRefresh = res;
      });
      return Promise.resolve(true);
    });

    const { container } = render(
      <Dropdown
        projectList={Promise.resolve(PAGE_1)}
        selected={null}
        setSelectedProject={jest.fn()}
        user={user}
      />,
    );

    await waitFor(() =>
      expect(container.querySelector("button")).not.toBeDisabled(),
    );
    await act(async () => {
      fireEvent.click(container.querySelector("button"));
    });
    await waitFor(() => expect(Swal.fire).toHaveBeenCalledTimes(1));

    const tableContainer = document.querySelector(
      ".experiment-table-container",
    );
    const searchInput = document.getElementById("experiment-search");

    // Activate search (sets isSearchActive = true and populates searchInput)
    fireEvent.input(searchInput, { target: { value: "Exp" } });
    await act(async () => {
      jest.advanceTimersByTime(300);
    });
    await waitFor(() => expect(searchProjectsByName).toHaveBeenCalledTimes(1));

    // Click Refresh
    const refreshBtn = document.getElementById("experiment-refresh-btn");
    await act(async () => {
      fireEvent.click(refreshBtn);
      resolveRefresh(PAGE_1);
    });
    await waitFor(() => expect(refreshBtn.disabled).toBe(false));

    // Search input must be cleared
    expect(searchInput.value).toBe("");

    // Scroll near bottom — isSearchActive must be false, so page 2 is fetched
    await act(async () => {
      scrollNearBottom(tableContainer);
    });
    await waitFor(() => expect(getProjectsPage).toHaveBeenCalledWith(user, 2));

    jest.useRealTimers();
  });

  it("closing and reopening the modal shows only the page-1 list (no stale rows)", async () => {
    getProjectsPage.mockResolvedValue(PAGE_2);

    const user = makeUser(2);
    const { container } = render(
      <Dropdown
        projectList={user.projectList}
        selected={null}
        setSelectedProject={jest.fn()}
        user={user}
      />,
    );

    await waitFor(() =>
      expect(container.querySelector("button")).not.toBeDisabled(),
    );

    // First open + scroll to load page 2
    await act(async () => {
      fireEvent.click(container.querySelector("button"));
    });
    await waitFor(() => expect(Swal.fire).toHaveBeenCalledTimes(1));

    const tableContainer = document.querySelector(
      ".experiment-table-container",
    );
    await act(async () => {
      scrollNearBottom(tableContainer);
    });
    await waitFor(() =>
      expect(
        document.querySelector("[data-project-id='10']"),
      ).toBeInTheDocument(),
    );

    // Simulate close: remove the modal DOM that our Swal mock inserted
    document
      .querySelector(".experiment-modal-container")
      ?.parentElement?.remove();

    // Reopen
    await act(async () => {
      fireEvent.click(container.querySelector("button"));
    });
    await waitFor(() => expect(Swal.fire).toHaveBeenCalledTimes(2));

    // Only page-1 rows must be present; page-2 row must not exist
    expect(
      document.querySelector("[data-project-id='10']"),
    ).not.toBeInTheDocument();
    expect(document.querySelector("[data-project-id='1']")).toBeInTheDocument();
    expect(document.querySelector("[data-project-id='2']")).toBeInTheDocument();
  });

  it("triggers getProjectsPage(user, 2) and appends new rows when scrolled near bottom", async () => {
    getProjectsPage.mockResolvedValue(PAGE_2);

    const user = makeUser(2);
    const { container } = render(
      <Dropdown
        projectList={user.projectList}
        selected={null}
        setSelectedProject={jest.fn()}
        user={user}
      />,
    );

    // Wait for page-1 list to resolve (button becomes enabled)
    await waitFor(() =>
      expect(container.querySelector("button")).not.toBeDisabled(),
    );

    // Open the modal
    await act(async () => {
      fireEvent.click(container.querySelector("button"));
    });

    await waitFor(() => expect(Swal.fire).toHaveBeenCalledTimes(1));

    // Scroll near the bottom of the table container
    const tableContainer = document.querySelector(
      ".experiment-table-container",
    );
    await act(async () => {
      scrollNearBottom(tableContainer);
    });

    // getProjectsPage must have been called with page 2
    await waitFor(() => expect(getProjectsPage).toHaveBeenCalledWith(user, 2));

    // The new row must appear in the DOM
    await waitFor(() =>
      expect(
        document.querySelector("[data-project-id='10']"),
      ).toBeInTheDocument(),
    );
  });
});

describe("Dropdown – debounced API search", () => {
  it("fires searchProjectsByName after the 300ms debounce delay", async () => {
    jest.useFakeTimers();
    searchProjectsByName.mockResolvedValue([]);

    const user = makeUser(1);
    const { container } = render(
      <Dropdown
        projectList={PAGE_1}
        selected={null}
        setSelectedProject={jest.fn()}
        user={user}
      />,
    );

    await act(async () => {
      fireEvent.click(container.querySelector("button"));
    });
    await waitFor(() => expect(Swal.fire).toHaveBeenCalledTimes(1));

    const searchInput = document.getElementById("experiment-search");
    fireEvent.input(searchInput, { target: { value: "Exp" } });

    expect(searchProjectsByName).not.toHaveBeenCalled();

    await act(async () => {
      jest.advanceTimersByTime(299);
    });
    expect(searchProjectsByName).not.toHaveBeenCalled();

    await act(async () => {
      jest.advanceTimersByTime(1);
    });
    expect(searchProjectsByName).toHaveBeenCalledWith(user, "Exp");

    jest.useRealTimers();
  });

  it("shows a spinner row while the API call is in flight and removes it after", async () => {
    jest.useFakeTimers();
    let resolveSearch;
    const pending = new Promise((res) => {
      resolveSearch = res;
    });
    searchProjectsByName.mockReturnValueOnce(pending);

    const user = makeUser(1);
    const { container } = render(
      <Dropdown
        projectList={PAGE_1}
        selected={null}
        setSelectedProject={jest.fn()}
        user={user}
      />,
    );

    await act(async () => {
      fireEvent.click(container.querySelector("button"));
    });
    await waitFor(() => expect(Swal.fire).toHaveBeenCalledTimes(1));

    const searchInput = document.getElementById("experiment-search");
    fireEvent.input(searchInput, { target: { value: "test" } });

    await act(async () => {
      jest.advanceTimersByTime(300);
    });

    expect(
      document.getElementById("experiment-spinner-row"),
    ).toBeInTheDocument();

    await act(async () => {
      resolveSearch([]);
    });

    expect(
      document.getElementById("experiment-spinner-row"),
    ).not.toBeInTheDocument();

    jest.useRealTimers();
  });

  it("renders search results and excludes EasyEyesResources", async () => {
    jest.useFakeTimers();
    searchProjectsByName.mockResolvedValue([
      { id: 5, name: "My Experiment", created_at: "2024-01-01T00:00:00Z" },
      { id: 6, name: "EasyEyesResources", created_at: "2024-01-01T00:00:00Z" },
    ]);

    const user = makeUser(1);
    const { container } = render(
      <Dropdown
        projectList={PAGE_1}
        selected={null}
        setSelectedProject={jest.fn()}
        user={user}
      />,
    );

    await act(async () => {
      fireEvent.click(container.querySelector("button"));
    });
    await waitFor(() => expect(Swal.fire).toHaveBeenCalledTimes(1));

    const searchInput = document.getElementById("experiment-search");
    fireEvent.input(searchInput, { target: { value: "My" } });

    await act(async () => {
      jest.advanceTimersByTime(300);
    });

    await waitFor(() =>
      expect(
        document.querySelector("[data-project-id='5']"),
      ).toBeInTheDocument(),
    );
    expect(
      document.querySelector("[data-project-id='6']"),
    ).not.toBeInTheDocument();

    jest.useRealTimers();
  });

  it("restores the cached list and does not call searchProjectsByName when input is cleared", async () => {
    jest.useFakeTimers();
    searchProjectsByName.mockResolvedValue([
      { id: 99, name: "API Result", created_at: "2024-01-01T00:00:00Z" },
    ]);

    const user = makeUser(1);
    const { container } = render(
      <Dropdown
        projectList={PAGE_1}
        selected={null}
        setSelectedProject={jest.fn()}
        user={user}
      />,
    );

    await act(async () => {
      fireEvent.click(container.querySelector("button"));
    });
    await waitFor(() => expect(Swal.fire).toHaveBeenCalledTimes(1));

    const searchInput = document.getElementById("experiment-search");

    // Type a term to trigger the API
    fireEvent.input(searchInput, { target: { value: "API" } });
    await act(async () => {
      jest.advanceTimersByTime(300);
    });
    await waitFor(() => expect(searchProjectsByName).toHaveBeenCalledTimes(1));

    // Now clear the field
    searchProjectsByName.mockClear();
    fireEvent.input(searchInput, { target: { value: "" } });
    await act(async () => {
      jest.advanceTimersByTime(300);
    });

    expect(searchProjectsByName).not.toHaveBeenCalled();

    await waitFor(() =>
      expect(
        document.querySelector("[data-project-id='1']"),
      ).toBeInTheDocument(),
    );
    expect(document.querySelector("[data-project-id='2']")).toBeInTheDocument();

    jest.useRealTimers();
  });

  it("scroll near bottom while search term is active does not call getProjectsPage", async () => {
    jest.useFakeTimers();
    searchProjectsByName.mockResolvedValue([]);

    const user = makeUser(2);
    const { container } = render(
      <Dropdown
        projectList={PAGE_1}
        selected={null}
        setSelectedProject={jest.fn()}
        user={user}
      />,
    );

    await act(async () => {
      fireEvent.click(container.querySelector("button"));
    });
    await waitFor(() => expect(Swal.fire).toHaveBeenCalledTimes(1));

    const tableContainer = document.querySelector(
      ".experiment-table-container",
    );
    const searchInput = document.getElementById("experiment-search");

    // Fire debounce with non-empty term — sets isSearchActive = true
    fireEvent.input(searchInput, { target: { value: "Exp" } });
    await act(async () => {
      jest.advanceTimersByTime(300);
    });

    // Scroll near bottom while search is active
    await act(async () => {
      scrollNearBottom(tableContainer);
    });

    expect(getProjectsPage).not.toHaveBeenCalled();

    jest.useRealTimers();
  });

  it("calls getProjectsPage after the search field is cleared", async () => {
    jest.useFakeTimers();
    searchProjectsByName.mockResolvedValue([]);
    getProjectsPage.mockResolvedValue(PAGE_2);

    const user = makeUser(2);
    const { container } = render(
      <Dropdown
        projectList={PAGE_1}
        selected={null}
        setSelectedProject={jest.fn()}
        user={user}
      />,
    );

    await act(async () => {
      fireEvent.click(container.querySelector("button"));
    });
    await waitFor(() => expect(Swal.fire).toHaveBeenCalledTimes(1));

    const tableContainer = document.querySelector(
      ".experiment-table-container",
    );
    const searchInput = document.getElementById("experiment-search");

    // Activate search (isSearchActive = true)
    fireEvent.input(searchInput, { target: { value: "Exp" } });
    await act(async () => {
      jest.advanceTimersByTime(300);
    });
    await waitFor(() => expect(searchProjectsByName).toHaveBeenCalledTimes(1));

    // Clear the field (isSearchActive = false, cache restored)
    fireEvent.input(searchInput, { target: { value: "" } });
    await act(async () => {
      jest.advanceTimersByTime(300);
    });

    // Scroll near bottom — page load should proceed
    await act(async () => {
      scrollNearBottom(tableContainer);
    });

    await waitFor(() => expect(getProjectsPage).toHaveBeenCalledWith(user, 2));

    jest.useRealTimers();
  });

  it("clicking a row in search results calls setSelectedProject with the correct project", async () => {
    jest.useFakeTimers();
    const searchResult = {
      id: 77,
      name: "Clicked Experiment",
      created_at: "2024-03-01T00:00:00Z",
    };
    searchProjectsByName.mockResolvedValue([searchResult]);

    const setSelectedProject = jest.fn();
    const user = makeUser(1);
    const { container } = render(
      <Dropdown
        projectList={PAGE_1}
        selected={null}
        setSelectedProject={setSelectedProject}
        user={user}
      />,
    );

    await act(async () => {
      fireEvent.click(container.querySelector("button"));
    });
    await waitFor(() => expect(Swal.fire).toHaveBeenCalledTimes(1));

    const searchInput = document.getElementById("experiment-search");
    fireEvent.input(searchInput, { target: { value: "Clicked" } });

    await act(async () => {
      jest.advanceTimersByTime(300);
    });

    await waitFor(() =>
      expect(
        document.querySelector("[data-project-id='77']"),
      ).toBeInTheDocument(),
    );

    await act(async () => {
      fireEvent.click(document.querySelector("[data-project-id='77']"));
    });

    expect(setSelectedProject).toHaveBeenCalledWith(searchResult);

    jest.useRealTimers();
  });
});

describe("Dropdown – CSV counts, sorting, and minimum filter", () => {
  const openPicker = async (user = makeUser(1)) => {
    const { container } = render(
      <Dropdown
        projectList={PAGE_1}
        selected={null}
        setSelectedProject={jest.fn()}
        user={user}
      />,
    );
    await act(async () => {
      fireEvent.click(container.querySelector("button"));
    });
    await waitFor(() => expect(Swal.fire).toHaveBeenCalledTimes(1));
  };

  const rowIds = () =>
    [...document.querySelectorAll(".experiment-row")].map((row) =>
      row.getAttribute("data-project-id"),
    );

  it("uses study wording and provides three sortable headings", async () => {
    await openPicker();

    expect(Swal.fire.mock.calls[0][0].title).toBe("Select a study");
    expect(document.getElementById("experiment-search").placeholder).toBe(
      "Search studies …",
    );
    expect(
      [...document.querySelectorAll(".experiment-sort-button")].map(
        (button) => button.childNodes[0].textContent,
      ),
    ).toEqual([
      "Study name",
      "# of CSV files",
      expect.stringMatching(/^Date \(.+, UTC[+-]\d{2}:\d{2}\)$/),
    ]);

    const minimum = document.getElementById("experiment-csv-min");
    expect(minimum.value).toBe("0");
    expect(minimum.min).toBe("0");
    expect(minimum.step).toBe("1");
    expect(
      document
        .querySelector(".experiment-csv-filter")
        .textContent.replace(/\s+/g, " ")
        .trim(),
    ).toBe("Require at least CSV file.");
  });

  it.each([
    ["summer", "2026-07-01T12:00:00Z", "UTC-04:00"],
    ["winter", "2026-12-21T12:00:00Z", "UTC-05:00"],
  ])(
    "uses the New York %s offset from the session date",
    (_season, sessionDate, offset) => {
      expect(
        formatDateColumnHeader(new Date(sessionDate), "America/New_York"),
      ).toBe(`Date (America/New_York, ${offset})`);
    },
  );

  it("writes a zero offset explicitly for UTC", () => {
    expect(
      formatDateColumnHeader(new Date("2026-12-21T12:00:00Z"), "UTC"),
    ).toBe("Date (UTC, UTC+00:00)");
  });

  it("preserves a non-hour UTC offset", () => {
    expect(
      formatDateColumnHeader(new Date("2026-12-21T12:00:00Z"), "Asia/Kolkata"),
    ).toBe("Date (Asia/Kolkata, UTC+05:30)");
  });

  it("shows CSV counts and hides only studies below the minimum", async () => {
    getDataFolderCsvLength.mockImplementation(async (_user, project) => [
      project.id === 1 ? 0 : 7,
      false,
    ]);
    await openPicker();

    await waitFor(() => {
      expect(
        document.querySelector(
          "[data-project-id='1'] .experiment-csv-count-cell",
        ),
      ).toHaveTextContent("0");
      expect(
        document.querySelector(
          "[data-project-id='2'] .experiment-csv-count-cell",
        ),
      ).toHaveTextContent("7");
    });

    const minimum = document.getElementById("experiment-csv-min");
    fireEvent.input(minimum, { target: { value: "1" } });
    expect(document.querySelector("[data-project-id='1']")).toBeNull();
    expect(document.querySelector("[data-project-id='2']")).toBeInTheDocument();

    fireEvent.input(minimum, { target: { value: "0" } });
    expect(document.querySelector("[data-project-id='1']")).toBeInTheDocument();
    expect(
      document.querySelector(
        "[data-project-id='1'] .experiment-csv-count-cell",
      ),
    ).toHaveTextContent("0");

    fireEvent.input(minimum, { target: { value: "8" } });
    expect(document.querySelectorAll(".experiment-row")).toHaveLength(0);
    expect(document.querySelector(".experiment-empty-cell")).toHaveTextContent(
      "No studies found.",
    );

    fireEvent.input(minimum, { target: { value: "0" } });
    fireEvent.input(minimum, { target: { value: "-1" } });
    expect(minimum.value).toBe("0");
    expect(rowIds()).toHaveLength(2);
  });

  it("sorts the whole table by every heading and reverses on a second click", async () => {
    getDataFolderCsvLength.mockImplementation(async (_user, project) => [
      project.id === 1 ? 2 : 10,
      false,
    ]);
    await openPicker();
    await waitFor(() => {
      expect(
        document.querySelector(
          "[data-project-id='1'] .experiment-csv-count-cell",
        ),
      ).toHaveTextContent("2");
      expect(
        document.querySelector(
          "[data-project-id='2'] .experiment-csv-count-cell",
        ),
      ).toHaveTextContent("10");
    });

    // The initial list is newest first.
    expect(rowIds()).toEqual(["2", "1"]);

    fireEvent.click(document.querySelector("[data-sort-key='name']"));
    expect(rowIds()).toEqual(["1", "2"]);
    fireEvent.click(document.querySelector("[data-sort-key='name']"));
    expect(rowIds()).toEqual(["2", "1"]);

    fireEvent.click(document.querySelector("[data-sort-key='csvCount']"));
    expect(rowIds()).toEqual(["1", "2"]);
    fireEvent.click(document.querySelector("[data-sort-key='csvCount']"));
    expect(rowIds()).toEqual(["2", "1"]);

    fireEvent.click(document.querySelector("[data-sort-key='date']"));
    expect(rowIds()).toEqual(["1", "2"]);
    fireEvent.click(document.querySelector("[data-sort-key='date']"));
    expect(rowIds()).toEqual(["2", "1"]);
  });

  it("re-sorts rows when CSV counts arrive after count sorting is selected", async () => {
    const pending = {};
    getDataFolderCsvLength.mockImplementation(
      (_user, project) =>
        new Promise((resolve) => {
          pending[project.id] = resolve;
        }),
    );
    await openPicker();

    fireEvent.click(document.querySelector("[data-sort-key='csvCount']"));
    expect(rowIds()).toEqual(["1", "2"]);

    await act(async () => {
      pending[2]([1, false]);
      pending[1]([100, false]);
    });
    await waitFor(() => {
      expect(
        document.querySelector(
          "[data-project-id='1'] .experiment-csv-count-cell",
        ),
      ).toHaveTextContent("100");
      expect(
        document.querySelector(
          "[data-project-id='2'] .experiment-csv-count-cell",
        ),
      ).toHaveTextContent("1");
    });
    expect(rowIds()).toEqual(["2", "1"]);
  });

  it("applies the CSV minimum to server search results", async () => {
    jest.useFakeTimers();
    searchProjectsByName.mockResolvedValue([
      { id: 5, name: "No data", created_at: "2024-01-01T00:00:00Z" },
      { id: 6, name: "Has data", created_at: "2024-01-02T00:00:00Z" },
    ]);
    getDataFolderCsvLength.mockImplementation(async (_user, project) => [
      project.id === 5 ? 0 : 3,
      false,
    ]);
    await openPicker();

    fireEvent.input(document.getElementById("experiment-csv-min"), {
      target: { value: "1" },
    });
    fireEvent.input(document.getElementById("experiment-search"), {
      target: { value: "data" },
    });
    await act(async () => {
      jest.advanceTimersByTime(300);
    });

    await waitFor(() =>
      expect(
        document.querySelector(
          "[data-project-id='6'] .experiment-csv-count-cell",
        ),
      ).toHaveTextContent("3"),
    );
    expect(document.querySelector("[data-project-id='5']")).toBeNull();
    jest.useRealTimers();
  });

  it("shares one OAuth client across study count requests", async () => {
    await openPicker();

    const options = getDataFolderCsvLength.mock.calls.map((call) => call[2]);
    expect(options).toHaveLength(2);
    expect(options[0]).toEqual(
      expect.objectContaining({
        throwOnError: true,
        client: expect.any(Object),
      }),
    );
    expect(options[0].client).toBe(options[1].client);
  });

  it("reloads the shared OAuth client after Refresh refreshes the study list", async () => {
    const user = makeUser(1);
    await openPicker(user);
    const initialClient = getDataFolderCsvLength.mock.calls[0][2].client;

    const refreshButton = document.getElementById("experiment-refresh-btn");
    fireEvent.click(refreshButton);
    await waitFor(() => expect(refreshButton.disabled).toBe(false));
    await waitFor(() =>
      expect(getDataFolderCsvLength).toHaveBeenCalledTimes(4),
    );

    const refreshedClient = getDataFolderCsvLength.mock.calls[2][2].client;
    expect(refreshedClient).not.toBe(initialClient);
  });

  it("shows three animated dots while a CSV count is pending", async () => {
    getDataFolderCsvLength.mockReturnValue(new Promise(() => {}));
    await openPicker();

    const loading = document.querySelector(
      "[data-project-id='1'] .experiment-csv-loading",
    );
    expect(loading).toBeInTheDocument();
    expect(loading).toHaveAttribute("aria-label", "Counting CSV files");
    expect(loading.children).toHaveLength(3);
  });

  it("keeps retrying a transient count failure and restores a qualifying study", async () => {
    jest.useFakeTimers();
    let firstProjectAttempts = 0;
    getDataFolderCsvLength.mockImplementation(async (_user, project) => {
      if (project.id === 1) {
        firstProjectAttempts++;
        if (firstProjectAttempts <= 2) {
          if (firstProjectAttempts === 1)
            throw Object.assign(new Error("Pavlovia temporarily unavailable"), {
              status: 500,
            });
          throw new Error("Pavlovia temporarily unavailable");
        }
        return [2, false];
      }
      return [1, false];
    });
    await openPicker();
    fireEvent.input(document.getElementById("experiment-csv-min"), {
      target: { value: "1" },
    });
    expect(document.querySelector("[data-project-id='1']")).toBeNull();

    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    expect(firstProjectAttempts).toBe(2);
    expect(document.querySelector("[data-project-id='1']")).toBeNull();

    await act(async () => {
      jest.advanceTimersByTime(2000);
    });
    expect(firstProjectAttempts).toBe(3);
    expect(getDataFolderCsvLength).toHaveBeenCalledTimes(4);
    expect(
      document.querySelector(
        "[data-project-id='1'] .experiment-csv-count-cell",
      ),
    ).toHaveTextContent("2");
  });

  it("shows a non-retryable count lookup as unknown and hides it above zero minimum", async () => {
    getDataFolderCsvLength.mockRejectedValue(
      Object.assign(new Error("404 Project Not Found"), { status: 404 }),
    );
    const user = makeUser(1);
    await openPicker(user);

    await waitFor(() =>
      expect(
        document.querySelector(
          "[data-project-id='1'] .experiment-csv-count-cell",
        ),
      ).toHaveTextContent("?"),
    );
    expect(rowIds()).toHaveLength(2);
    expect(
      document.querySelector(
        "[data-project-id='1'] .experiment-csv-count-cell",
      ),
    ).toHaveAttribute(
      "title",
      "CSV file count unavailable; study data not found",
    );
    expect(getDataFolderCsvLength).toHaveBeenCalledTimes(2);

    fireEvent.input(document.getElementById("experiment-csv-min"), {
      target: { value: "1" },
    });
    expect(rowIds()).toHaveLength(0);
    expect(getDataFolderCsvLength).toHaveBeenCalledWith(
      user,
      expect.objectContaining({ id: 1 }),
      expect.objectContaining({
        throwOnError: true,
        client: expect.any(Object),
      }),
    );
  });
  it("preserves existing row nodes as CSV counts arrive", async () => {
    const pending = {};
    getDataFolderCsvLength.mockImplementation(
      (_user, project) =>
        new Promise((resolve) => {
          pending[project.id] = resolve;
        }),
    );
    await openPicker();
    const firstRow = document.querySelector("[data-project-id='1']");
    const secondRow = document.querySelector("[data-project-id='2']");

    await act(async () => {
      pending[1]([1, false]);
    });
    await waitFor(() =>
      expect(
        document.querySelector(
          "[data-project-id='1'] .experiment-csv-count-cell",
        ),
      ).toHaveTextContent("1"),
    );
    expect(document.querySelector("[data-project-id='1']")).toBe(firstRow);
    expect(document.querySelector("[data-project-id='2']")).toBe(secondRow);

    await act(async () => {
      pending[2]([7, false]);
    });
    await waitFor(() =>
      expect(
        document.querySelector(
          "[data-project-id='2'] .experiment-csv-count-cell",
        ),
      ).toHaveTextContent("7"),
    );
    expect(document.querySelector("[data-project-id='1']")).toBe(firstRow);
    expect(document.querySelector("[data-project-id='2']")).toBe(secondRow);
  });
  it("ignores a stale zero count from before Refresh", async () => {
    let resolveOldCount;
    let refreshed = false;
    getDataFolderCsvLength.mockImplementation((_user, project) => {
      if (!refreshed && project.id === 1)
        return new Promise((resolve) => {
          resolveOldCount = resolve;
        });
      return Promise.resolve([refreshed && project.id === 1 ? 4 : 1, false]);
    });
    const user = makeUser(1);
    await openPicker(user);
    fireEvent.input(document.getElementById("experiment-csv-min"), {
      target: { value: "1" },
    });

    refreshed = true;
    const refreshButton = document.getElementById("experiment-refresh-btn");
    fireEvent.click(refreshButton);
    await waitFor(() => expect(refreshButton.disabled).toBe(false));
    await waitFor(() =>
      expect(
        document.querySelector(
          "[data-project-id='1'] .experiment-csv-count-cell",
        ),
      ).toHaveTextContent("4"),
    );

    await act(async () => {
      resolveOldCount([0, false]);
    });
    expect(
      document.querySelector(
        "[data-project-id='1'] .experiment-csv-count-cell",
      ),
    ).toHaveTextContent("4");
    expect(document.querySelector("[data-project-id='1']")).toBeInTheDocument();
  });
});

describe("Dropdown – adversarial regressions", () => {
  it("does not append list rows or clear the spinner during an active search", async () => {
    jest.useFakeTimers();
    let resolvePage;
    getProjectsPage.mockReturnValueOnce(
      new Promise((resolve) => {
        resolvePage = resolve;
      }),
    );
    let resolveSearch;
    searchProjectsByName.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveSearch = resolve;
      }),
    );
    const user = makeUser(2);
    const { container } = render(
      <Dropdown
        projectList={PAGE_1}
        selected={null}
        setSelectedProject={jest.fn()}
        user={user}
      />,
    );
    await act(async () => {
      fireEvent.click(container.querySelector("button"));
    });
    scrollNearBottom(document.querySelector(".experiment-table-container"));
    await waitFor(() => expect(getProjectsPage).toHaveBeenCalledTimes(1));

    fireEvent.input(document.getElementById("experiment-search"), {
      target: { value: "Page2" },
    });
    await act(async () => {
      jest.advanceTimersByTime(300);
    });
    expect(searchProjectsByName).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolvePage(PAGE_2);
    });
    const appendedDuringSearch = Boolean(
      document.querySelector("[data-project-id='10']"),
    );
    const spinnerDuringSearch = Boolean(
      document.getElementById("experiment-spinner-row"),
    );
    await act(async () => {
      resolveSearch([]);
    });

    expect(appendedDuringSearch).toBe(false);
    expect(spinnerDuringSearch).toBe(true);
  });

  it("appends older studies below existing rows without recreating them", async () => {
    let resolvePage;
    getProjectsPage.mockReturnValueOnce(
      new Promise((resolve) => {
        resolvePage = resolve;
      }),
    );
    const user = makeUser(2);
    const { container } = render(
      <Dropdown
        projectList={PAGE_1}
        selected={null}
        setSelectedProject={jest.fn()}
        user={user}
      />,
    );
    await act(async () => {
      fireEvent.click(container.querySelector("button"));
    });
    const recentRow = document.querySelector("[data-project-id='2']");
    const tableContainer = document.querySelector(
      ".experiment-table-container",
    );
    scrollNearBottom(tableContainer);
    await waitFor(() => expect(getProjectsPage).toHaveBeenCalledTimes(1));

    await act(async () => {
      resolvePage([
        { id: 10, name: "Older study", created_at: "2023-01-01T00:00:00Z" },
      ]);
    });
    await waitFor(() =>
      expect(document.querySelector("[data-project-id='10']")).toBeVisible(),
    );
    const ids = [...document.querySelectorAll(".experiment-row")].map((row) =>
      row.getAttribute("data-project-id"),
    );
    expect(ids).toEqual(["2", "1", "10"]);
    expect(document.querySelector("[data-project-id='2']")).toBe(recentRow);
  });

  it("selects the fresh search-result object when it duplicates a loaded project", async () => {
    jest.useFakeTimers();
    const loadedProject = {
      ...PAGE_1[0],
      last_activity_at: "2024-01-01T00:00:00Z",
    };
    const freshSearchResult = {
      ...PAGE_1[0],
      last_activity_at: "2024-02-01T00:00:00Z",
    };
    searchProjectsByName.mockResolvedValue([freshSearchResult]);
    const setSelectedProject = jest.fn();
    const user = makeUser(1);
    const { container } = render(
      <Dropdown
        projectList={[loadedProject, PAGE_1[1]]}
        selected={null}
        setSelectedProject={setSelectedProject}
        user={user}
      />,
    );

    await act(async () => {
      fireEvent.click(container.querySelector("button"));
    });
    fireEvent.input(document.getElementById("experiment-search"), {
      target: { value: "Experiment A" },
    });
    await act(async () => {
      jest.advanceTimersByTime(300);
    });
    await waitFor(() =>
      expect(
        document.querySelector("[data-project-id='1']"),
      ).toBeInTheDocument(),
    );

    fireEvent.click(document.querySelector("[data-project-id='1']"));
    expect(setSelectedProject).toHaveBeenCalledWith(freshSearchResult);
  });

  it("does not let a stale page request advance pagination after refresh", async () => {
    let resolveStalePage;
    const stalePage = new Promise((resolve) => {
      resolveStalePage = resolve;
    });
    getProjectsPage.mockReturnValueOnce(stalePage).mockResolvedValue(PAGE_2);
    const user = makeUser(3);
    const { container } = render(
      <Dropdown
        projectList={PAGE_1}
        selected={null}
        setSelectedProject={jest.fn()}
        user={user}
      />,
    );

    await act(async () => {
      fireEvent.click(container.querySelector("button"));
    });
    const tableContainer = document.querySelector(
      ".experiment-table-container",
    );
    scrollNearBottom(tableContainer);
    await waitFor(() =>
      expect(getProjectsPage).toHaveBeenNthCalledWith(1, user, 2),
    );

    const refreshButton = document.getElementById("experiment-refresh-btn");
    fireEvent.click(refreshButton);
    await waitFor(() => expect(refreshButton.disabled).toBe(false));
    await act(async () => {
      resolveStalePage(PAGE_2);
    });

    scrollNearBottom(tableContainer);
    await waitFor(() => expect(getProjectsPage).toHaveBeenCalledTimes(2));
    expect(getProjectsPage).toHaveBeenNthCalledWith(2, user, 2);
  });

  it("auto-fills a short viewport but does not automatically retry a failed page", async () => {
    jest.useFakeTimers();
    getProjectsPage.mockRejectedValue(new Error("offline"));
    const user = makeUser(2);
    const { container } = render(
      <Dropdown
        projectList={PAGE_1}
        selected={null}
        setSelectedProject={jest.fn()}
        user={user}
      />,
    );

    await act(async () => {
      fireEvent.click(container.querySelector("button"));
    });
    const tableContainer = document.querySelector(
      ".experiment-table-container",
    );
    Object.defineProperties(tableContainer, {
      clientHeight: { configurable: true, get: () => 400 },
      scrollHeight: { configurable: true, get: () => 0 },
    });

    await act(async () => {
      jest.runOnlyPendingTimers();
    });
    expect(getProjectsPage).toHaveBeenCalledTimes(1);

    await act(async () => {
      jest.runOnlyPendingTimers();
    });
    expect(getProjectsPage).toHaveBeenCalledTimes(1);
  });

  it("blocks pagination until a pending refresh has reset the cursor", async () => {
    let resolveStalePage;
    const stalePage = new Promise((resolve) => {
      resolveStalePage = resolve;
    });
    let resolveRefresh;
    const refresh = new Promise((resolve) => {
      resolveRefresh = resolve;
    });
    getProjectsPage.mockReturnValueOnce(stalePage).mockResolvedValue(PAGE_2);
    const user = makeUser(3);
    user.initProjectList = jest.fn().mockReturnValue(refresh);
    const { container } = render(
      <Dropdown
        projectList={PAGE_1}
        selected={null}
        setSelectedProject={jest.fn()}
        user={user}
      />,
    );

    await act(async () => {
      fireEvent.click(container.querySelector("button"));
    });
    const tableContainer = document.querySelector(
      ".experiment-table-container",
    );
    scrollNearBottom(tableContainer);
    await waitFor(() => expect(getProjectsPage).toHaveBeenCalledTimes(1));

    const refreshButton = document.getElementById("experiment-refresh-btn");
    fireEvent.click(refreshButton);
    await act(async () => {
      resolveStalePage(PAGE_2);
    });

    // Do not paginate the stale list while its replacement is still loading.
    scrollNearBottom(tableContainer);
    const callsDuringRefresh = getProjectsPage.mock.calls.length;
    await act(async () => {
      resolveRefresh(true);
    });
    await waitFor(() => expect(refreshButton.disabled).toBe(false));
    expect(callsDuringRefresh).toBe(1);

    scrollNearBottom(tableContainer);
    await waitFor(() => expect(getProjectsPage).toHaveBeenCalledTimes(2));
    expect(getProjectsPage).toHaveBeenNthCalledWith(2, user, 2);
  });
});
