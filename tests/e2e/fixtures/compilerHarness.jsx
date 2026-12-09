import React from "react";
import { createRoot } from "react-dom/client";
import Running from "../../../source/Running";
import { getProlificStudySubmissions } from "../../../source/components/prolificIntegration";

const studyConfig = (title, url) => ({
  titleOfStudy: title,
  participantRecruitmentServiceName: "Prolific",
  prolificSettingsValidated: true,
  descriptionOfStudy: `${title} description`,
  _online1InternalName: title,
  experimentUrl: url,
  _participantsHowMany: 20,
  _participantDurationMinutes: 15,
  _online2Pay: 2,
  _online2PayPerHour: 8,
  _prolific2CompletionPath: "approveAndPay",
  prolificWorkspaceProjectId: "workspace-e2e",
});

const studies = {
  newlyCompiled: {
    id: "newlyCompiled",
    name: "Newly compiled study",
    runnable: true,
    previous: false,
    config: studyConfig("Newly compiled study", "https://run.invalid/new"),
    files: {
      ".easyeyes/prolific-study-config.json": JSON.stringify(
        studyConfig("Newly compiled study", "https://run.invalid/new"),
      ),
    },
  },
  existing: {
    id: "existing",
    name: "Study with existing ID",
    runnable: true,
    previous: true,
    config: studyConfig("Existing study", "https://run.invalid/existing"),
    files: { "ProlificStudyId.txt": "existing-123" },
  },
  missing: {
    id: "missing",
    name: "Study without ID",
    runnable: true,
    previous: true,
    config: studyConfig("Selected study B", "https://run.invalid/study-b"),
    files: {},
  },
  followUp: {
    id: "followUp",
    name: "Follow-up study",
    runnable: true,
    previous: true,
    config: {
      ...studyConfig("ColorRsvp21", "https://run.invalid/follow-up"),
      _prolific3ParticipantInPreviousStudyInclude: "ColorRsvp17",
    },
    files: {},
  },
  legacy: {
    id: "legacy",
    name: "Legacy study",
    runnable: true,
    previous: true,
    config: null,
    files: {},
  },
  unavailable: {
    id: "unavailable",
    name: "Unavailable study",
    runnable: false,
    previous: true,
    config: null,
    files: {},
  },
};

window.__EASYEYES_E2E__ = {
  resultDownloads: [],
  repositories: Object.fromEntries(
    Object.values(studies).map((study) => [
      study.id,
      { files: { ...study.files }, commits: [] },
    ]),
  ),
};

class RunningFixture extends Running {
  componentDidMount() {
    this.focusDiagnostics();
    void this.refreshProlificAccess();
  }
  componentDidUpdate(prevProps) {
    if (this.props.prolificToken !== prevProps.prolificToken)
      void this.refreshProlificAccess();
  }
}

const noOp = () => {};
const functions = {
  handleSetActivateExperiment: noOp,
  handleUpdateUser: noOp,
  getProlificStudySubmissionDetails: (
    _user,
    token,
    _repoId,
    studyId,
    _current,
    study,
  ) => getProlificStudySubmissions(token, studyId, study),
};

function CompilerHarness() {
  const [selectedId, setSelectedId] = React.useState("newlyCompiled");
  const [prolificToken, setProlificToken] =
    React.useState("e2e-prolific-token");
  React.useEffect(() => {
    window.__EASYEYES_E2E__.setProlificToken = setProlificToken;
    return () => delete window.__EASYEYES_E2E__.setProlificToken;
  }, []);
  const study = studies[selectedId];
  const user = React.useMemo(
    () => ({
      username: "e2e-scientist",
      currentExperiment: studyConfig(
        "Unrelated current study",
        "https://run.invalid/unrelated",
      ),
    }),
    [],
  );

  return (
    <main style={{ maxWidth: 1050, margin: "24px auto", fontFamily: "Arial" }}>
      <h1>EasyEyes Compiler</h1>
      <label htmlFor="study-picker">Selected compiled study</label>{" "}
      <select
        id="study-picker"
        value={selectedId}
        onChange={(event) => setSelectedId(event.target.value)}
      >
        {Object.values(studies).map((item) => (
          <option key={item.id} value={item.id}>
            {item.name}
          </option>
        ))}
      </select>
      <section data-testid="running-actions" style={{ marginTop: 24 }}>
        <RunningFixture
          key={study.id}
          user={user}
          activeExperiment={{ id: study.id, name: study.name }}
          projectName={study.name}
          prolificToken={prolificToken}
          currentProlificConfig={study.config}
          experimentStatus={study.runnable ? "RUNNING" : "INACTIVE"}
          viewingPreviousExperiment={study.previous}
          previousExperimentViewed={{
            previousExperimentStatus: study.runnable ? "RUNNING" : "INACTIVE",
            previousRecruitmentInformation: { recruitmentServiceName: null },
            previousProlificConfig: study.config,
          }}
          functions={functions}
          compileWarnings={
            study.id === "newlyCompiled" &&
            new URLSearchParams(window.location.search).has("warnings")
              ? [
                  {
                    kind: "warning",
                    name: "Warning: 1 missing phrase",
                    message:
                      'This study’s source references 1 key that is not defined in International Phrases:<br>EE_exampleMissingPhrase<br><span class="alert-section"><strong>Can I run the study?</strong> Yes, if the missing phrases are not essential. If the study tries to display one, it will show a missing-phrase error instead.</span><br><span class="alert-section"><strong>Report the problem.</strong> Please select “Report bug” at the top of this page to notify the developers. To fix the problem, they will either remove unused keys from the source or add missing keys and their translations to International Phrases.</span>',
                    hint: "",
                    parameters: [],
                  },
                ]
              : []
          }
          scrollToCurrentStep={noOp}
        />
      </section>
    </main>
  );
}

const root = createRoot(document.getElementById("root"));
if (new URLSearchParams(window.location.search).has("groupValidation")) {
  import("./groupValidation.jsx").then(({ default: GroupValidation }) =>
    root.render(<GroupValidation />),
  );
} else if (
  new URLSearchParams(window.location.search).has("glossaryDiagnostics")
) {
  // Keep Table's styles isolated from the existing Running fixtures.
  import("./glossaryDiagnostics.jsx").then(({ default: GlossaryDiagnostics }) =>
    root.render(<GlossaryDiagnostics />),
  );
} else {
  root.render(<CompilerHarness />);
}
