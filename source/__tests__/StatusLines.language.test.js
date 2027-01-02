jest.mock("sweetalert2", () => ({
  fire: jest.fn(),
}));

jest.mock("../../threshold/preprocess/gitlabUtils", () => ({
  createOrUpdateProlificToken: jest.fn(),
  DEFAULT_EXPERIMENT_LANGUAGE: "en",
}));

jest.mock("../../threshold/preprocess/global", () => ({
  compatibilityRequirements: { t: "" },
}));

jest.mock("../../threshold/preprocess/getDuration", () => ({
  durations: { durationForStatusline: "EasyEyes=5, _online2Minutes=6" },
}));

jest.mock("../components/ExperimentNeeds", () => ({
  displayExperimentNeedsPopup: jest.fn(),
}));

jest.mock("../repositoryState", () => ({
  isEmptyRepository: jest.fn(() => false),
}));

import React from "react";
import StatusLines from "../StatusLines";
import { fireEvent, render, screen } from "@testing-library/react";
import { displayExperimentNeedsPopup } from "../components/ExperimentNeeds";

const previousExperimentViewed = {
  originalFileName: "study.csv",
  previousExperimentStatus: "RUNNING",
  previousCompatibilityRequirements: "",
  previousExperimentDuration: "EasyEyes=5, _online2Minutes=6",
  previousExperimentLanguage: null,
  previousExperimentPhrasesColumnName: null,
  previousRecruitmentInformation: {},
};

const baseProps = {
  activeExperiment: "new",
  previousExperimentViewed,
  user: {
    name: "Ada",
    username: "ada",
    avatar_url: "",
    currentExperiment: { _language: "ar" },
  },
  prolificToken: null,
  prolificAccount: null,
  filename: "study.csv",
  projectName: "study",
  experimentStatus: "RUNNING",
  functions: {
    getprofileStatement: jest.fn(),
    getProlificStudySubmissionDetails: jest.fn(),
  },
  prolificStudyStatus: "",
  profileStatement: "",
  newRepo: { name: "study" },
  completedSteps: [],
};

it.each([
  [null, "Connect to Prolific"],
  ["saved-token", "Change Prolific token"],
])(
  "shows token guidance after the lookup settles (%s)",
  (prolificToken, button) => {
    const message =
      /failed to connect, please check if your prolific token is correct/i;
    const { rerender } = render(
      <StatusLines
        {...baseProps}
        prolificToken={prolificToken}
        prolificAccount={undefined}
      />,
    );
    expect(screen.queryByText(message)).not.toBeInTheDocument();

    rerender(<StatusLines {...baseProps} prolificToken={prolificToken} />);
    expect(screen.getByText(message)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: button })).toBeInTheDocument();
  },
);

it("omits the phrase-analysis status row and download button even when a report exists", () => {
  const phraseAnalysis = {
    schemaVersion: 1,
    fullRuntimeAnswerAvailable: false,
    candidateKeys: ["EE_test"],
  };
  render(
    <StatusLines
      {...baseProps}
      user={{ ...baseProps.user, currentExperiment: { phraseAnalysis } }}
    />,
  );
  expect(screen.queryByText("Phrase analysis:")).not.toBeInTheDocument();
  expect(screen.queryByText(/Phrase analysis/i)).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: /Download phrase report/i }),
  ).not.toBeInTheDocument();
});

describe("StatusLines _language", () => {
  it("shows the spreadsheet _language for the study just compiled", () => {
    render(<StatusLines {...baseProps} />);

    expect(screen.getByText("_language")).toBeInTheDocument();
    expect(screen.getByText("ar")).toBeInTheDocument();
  });

  it("shows the glossary default when _language was not assigned", () => {
    render(
      <StatusLines
        {...baseProps}
        user={{
          ...baseProps.user,
          currentExperiment: {},
        }}
      />,
    );

    expect(screen.getByText("_language")).toBeInTheDocument();
    expect(screen.getByText("en")).toBeInTheDocument();
  });

  it("displays whatever string is stored, including codes longer than two letters", () => {
    render(
      <StatusLines
        {...baseProps}
        activeExperiment={{ id: 7, name: "old-study" }}
        previousExperimentViewed={{
          ...previousExperimentViewed,
          previousExperimentLanguage: "zh-Hans",
        }}
      />,
    );

    expect(screen.getByText("_language")).toBeInTheDocument();
    expect(screen.getByText("zh-Hans")).toBeInTheDocument();
    expect(screen.queryByText("ar")).not.toBeInTheDocument();
  });
});

describe("StatusLines _phrasesColumnName", () => {
  it("is hidden when the spreadsheet did not assign _phrasesColumnName", () => {
    render(<StatusLines {...baseProps} />);

    expect(screen.queryByText("_phrasesColumnName")).not.toBeInTheDocument();
  });

  it("is hidden when _phrasesColumnName is blank", () => {
    render(
      <StatusLines
        {...baseProps}
        user={{
          ...baseProps.user,
          currentExperiment: { _language: "ar", _phrasesColumnName: "  " },
        }}
      />,
    );

    expect(screen.queryByText("_phrasesColumnName")).not.toBeInTheDocument();
  });

  it("shows _phrasesColumnName right below _language for the study just compiled", () => {
    render(
      <StatusLines
        {...baseProps}
        user={{
          ...baseProps.user,
          currentExperiment: { _language: "ar", _phrasesColumnName: "A'" },
        }}
      />,
    );

    const languageTitle = screen.getByText("_language");
    const phrasesTitle = screen.getByText("_phrasesColumnName");
    expect(phrasesTitle).toBeInTheDocument();
    expect(screen.getByText("A'")).toBeInTheDocument();

    const languageLine = languageTitle.closest(".stage-fact");
    const phrasesLine = phrasesTitle.closest(".stage-fact");
    expect(languageLine.nextElementSibling).toBe(phrasesLine);
  });

  it("shows the _phrasesColumnName stored with a previously compiled study", () => {
    render(
      <StatusLines
        {...baseProps}
        activeExperiment={{ id: 7, name: "old-study" }}
        previousExperimentViewed={{
          ...previousExperimentViewed,
          previousExperimentLanguage: "it",
          previousExperimentPhrasesColumnName: "Italian_v2",
        }}
      />,
    );

    expect(screen.getByText("_phrasesColumnName")).toBeInTheDocument();
    expect(screen.getByText("Italian_v2")).toBeInTheDocument();
  });
});

describe("StatusLines study stages", () => {
  const opened = {
    ...baseProps,
    currentStep: "running",
    activeExperiment: { id: 7, name: "RsvpAndSound8" },
    projectName: "RsvpAndSound8",
    newRepo: null,
  };

  it("lists _online2Minutes with the parameters, and the estimated time after them", () => {
    render(<StatusLines {...opened} />);

    const online = screen.getByText("_online2Minutes").closest(".stage-fact");
    const estimate = screen.getByText("Estimated time").closest(".stage-fact");
    expect(online).toHaveTextContent("_online2Minutes6");
    expect(estimate).toHaveTextContent("Estimated time5 minutes");
    expect(
      screen.getByText("_language").closest(".stage-fact").nextElementSibling,
    ).toBe(online);
    expect(online.nextElementSibling).toBe(estimate);
    expect(estimate).toHaveClass("stage-fact-estimate");
    expect(online).not.toHaveClass("stage-fact-estimate");
  });

  it("shows only the estimated time for a study stored with a bare number", () => {
    render(
      <StatusLines
        {...opened}
        previousExperimentViewed={{
          ...previousExperimentViewed,
          previousExperimentDuration: "28",
        }}
      />,
    );

    expect(screen.queryByText("_online2Minutes")).not.toBeInTheDocument();
    expect(screen.getByText("28 minutes")).toBeInTheDocument();
  });

  // The text of a column's rows, in order.
  const rows = (stage) =>
    [...stage.querySelectorAll(".stage-row")].map((row) => row.textContent);

  it("heads the Pavlovia column with the repository name, over its status in two plain rows", () => {
    const { container } = render(<StatusLines {...opened} />);

    const pavlovia = container.querySelectorAll(".study-stages .stage")[1];
    expect(pavlovia.querySelector(".stage-name")).toHaveTextContent(
      "RsvpAndSound8",
    );
    expect(rows(pavlovia)).toEqual([
      "Study ready to run online.",
      "RUNNING MODE",
    ]);
    // Running: the step is done, so its node is a check.
    expect(pavlovia).toHaveClass("stage-done");
    expect(pavlovia.querySelector(".stage-node .bi-check")).not.toBeNull();
  });

  it("names the Prolific study even before there is one", () => {
    const { container, rerender } = render(<StatusLines {...opened} />);
    const prolific = () =>
      container.querySelectorAll(".study-stages .stage")[2];
    expect(prolific().querySelector(".stage-kicker")).toHaveTextContent(
      "Prolific study to recruit online",
    );
    expect(prolific()).toHaveClass("stage-todo");
    expect(prolific().querySelector(".stage-name")).toHaveTextContent(
      "RsvpAndSound8",
    );
    expect(prolific().querySelector(".stage-main")).toHaveTextContent(
      "None yet",
    );

    rerender(
      <StatusLines
        {...opened}
        prolificStudyStatus="Unpublished. 0/10 in progress"
      />,
    );
    expect(prolific()).not.toHaveClass("stage-todo");
    expect(prolific().querySelector(".stage-name")).toHaveTextContent(
      "RsvpAndSound8",
    );
    // A draft shows its status word alone, with no count, and its step is
    // not started: the node keeps its gray number.
    expect(rows(prolific())).toEqual(["Unpublished"]);
    expect(prolific()).not.toHaveClass("stage-done");
    expect(prolific()).not.toHaveClass("stage-active");
    expect(prolific().querySelector(".stage-node")).toHaveTextContent("3");
  });

  it("shows a published Prolific study's count and status in a row each, active until every place is taken, then done", () => {
    const { container, rerender } = render(
      <StatusLines
        {...opened}
        prolificStudyStatus="Active. 3/10 in progress"
      />,
    );
    const prolific = () =>
      container.querySelectorAll(".study-stages .stage")[2];
    const look = () => [
      prolific().className,
      prolific().querySelector(".stage-node").innerHTML,
    ];
    // Places left: active, the step's number in a green ring.
    expect(rows(prolific())).toEqual(["3/10 in progress", "Active"]);
    expect(prolific()).toHaveClass("stage-active");
    expect(prolific()).not.toHaveClass("stage-done");
    expect(prolific().querySelector(".stage-node")).toHaveTextContent("3");
    const whenActive = look();

    // "Awaiting review" and "Paused" are reported, but the node does not
    // depend on them: with places left the study is still active.
    for (const status of ["Paused", "Awaiting review"]) {
      rerender(
        <StatusLines
          {...opened}
          prolificStudyStatus={`${status}. 3/10 in progress`}
        />,
      );
      expect(rows(prolific())).toEqual(["3/10 in progress", status]);
      expect(look()).toEqual(whenActive);
    }

    // Every place taken: done, a check, whatever the status word.
    rerender(
      <StatusLines
        {...opened}
        prolificStudyStatus="Active. 10/10 in progress"
      />,
    );
    expect(prolific()).toHaveClass("stage-done");
    expect(prolific()).not.toHaveClass("stage-active");
    expect(prolific().querySelector(".stage-node .bi-check")).not.toBeNull();
    const whenDone = look();
    for (const status of ["Paused", "Awaiting review", "Completed"]) {
      rerender(
        <StatusLines
          {...opened}
          prolificStudyStatus={`${status}. 10/10 in progress`}
        />,
      );
      expect(rows(prolific())).toEqual(["10/10 in progress", status]);
      expect(look()).toEqual(whenDone);
    }

    // A study Prolific calls completed is done even with places left, or
    // with no count to read.
    for (const text of [
      "Completed. 8/10 in progress",
      "Completed. Submission progress unavailable",
    ]) {
      rerender(<StatusLines {...opened} prolificStudyStatus={text} />);
      expect(look()).toEqual(whenDone);
    }

    // Published, but no count to read: active.
    rerender(
      <StatusLines
        {...opened}
        prolificStudyStatus="Active. Submission progress unavailable"
      />,
    );
    expect(look()).toEqual(whenActive);
  });

  it("uses _online1InternalName as the Prolific study name when the study sets it", () => {
    const { container } = render(
      <StatusLines
        {...opened}
        prolificStudyStatus="Active. 3/10 in progress"
        previousExperimentViewed={{
          ...previousExperimentViewed,
          previousProlificConfig: { _online1InternalName: "Sound pilot B" },
        }}
      />,
    );

    const prolific = container.querySelectorAll(".study-stages .stage")[2];
    expect(prolific.querySelector(".stage-name")).toHaveTextContent(
      "Sound pilot B",
    );
  });
});

describe("StatusLines on the Run page", () => {
  it("goes back to the Compile page, as the New button used to", () => {
    const handleSetActivateExperiment = jest.fn();
    render(
      <StatusLines
        {...baseProps}
        currentStep="running"
        functions={{ ...baseProps.functions, handleSetActivateExperiment }}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Back to Compile page" }),
    );
    expect(handleSetActivateExperiment).toHaveBeenCalledWith("REFRESH");
  });

  it("offers no way back while a file is still being compiled", () => {
    render(<StatusLines {...baseProps} currentStep="upload" />);

    expect(
      screen.queryByRole("button", { name: "Back to Compile page" }),
    ).not.toBeInTheDocument();
  });

  it("opens the full compatibility statement from its label or its text", () => {
    render(
      <StatusLines
        {...baseProps}
        activeExperiment={{ id: 7, name: "old-study" }}
        previousExperimentViewed={{
          ...previousExperimentViewed,
          previousCompatibilityRequirements: "Needs Chrome on a desktop.",
        }}
      />,
    );

    fireEvent.click(screen.getByText("Device compatibility"));
    fireEvent.click(screen.getByText("Needs Chrome on a desktop."));
    expect(displayExperimentNeedsPopup).toHaveBeenCalledTimes(2);
  });

  it("folds the account lines behind a summary of both accounts", () => {
    const { container } = render(
      <StatusLines
        {...baseProps}
        currentStep="running"
        prolificToken="saved-token"
        prolificAccount={{ name: "Ada L", email: "ada@example.edu" }}
      />,
    );
    const list = container.querySelector(".status-lines");
    const summary = container.querySelector(".accounts-toggle");

    expect(summary).toHaveTextContent("Pavlovia ada");
    expect(summary).toHaveTextContent("Prolific ada@example.edu");
    expect(summary).toHaveAttribute("aria-expanded", "false");
    expect(list).toHaveClass("accounts-collapsible");
    expect(list).not.toHaveClass("accounts-open");
    // The lines and their buttons are still there, only folded away.
    expect(
      screen.getByRole("button", { name: "Log out of Pavlovia" }),
    ).toBeInTheDocument();

    fireEvent.click(summary);
    expect(summary).toHaveAttribute("aria-expanded", "true");
    expect(list).toHaveClass("accounts-open");

    fireEvent.click(summary);
    expect(summary).toHaveAttribute("aria-expanded", "false");
    expect(list).not.toHaveClass("accounts-open");
  });

  it("starts with the account lines open when Prolific still needs a token", () => {
    const { container } = render(
      <StatusLines {...baseProps} currentStep="running" />,
    );

    expect(container.querySelector(".accounts-toggle")).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(container.querySelector(".status-lines")).toHaveClass(
      "accounts-open",
    );
    expect(container.querySelector(".accounts-toggle")).not.toHaveTextContent(
      "Prolific",
    );
  });

  it("leaves the account lines as they are on the Compile page", () => {
    const { container } = render(
      <StatusLines {...baseProps} currentStep="upload" />,
    );

    expect(container.querySelector(".accounts-toggle")).toBeNull();
    expect(container.querySelector(".status-lines")).not.toHaveClass(
      "accounts-collapsible",
    );
  });

  it("shows the whole study URL as a link", () => {
    render(<StatusLines {...baseProps} currentStep="running" />);

    expect(
      screen.getByRole("link", { name: "https://run.pavlovia.org/ada/study" }),
    ).toHaveAttribute("href", "https://run.pavlovia.org/ada/study");
  });
});
