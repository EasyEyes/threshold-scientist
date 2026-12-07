import React from "react";
import Table from "../../../source/Table";
import Running from "../../../source/Running";
import App from "../../../source/App";
import { initGlossary } from "../../../threshold/parameters/glossaryRegistry";
import { initPhrases } from "../../../threshold/parameters/phrasesRegistry";
import {
  readyResourceListings,
  settledResourceCatalog,
} from "../../../threshold/preprocess/resourceCatalog";
import { getAuthConfig } from "../../../threshold/preprocess/auth/config";

// Table/preprocessing and App's upload-completion handoff are real. Catalog,
// GitLab persistence, and upload/activation completion are external fixtures.
class FixtureTable extends Table {
  async refreshGlossary() {
    initGlossary(await (await fetch("/e2e/glossary")).json());
    return true;
  }
  async refreshPhrases() {
    initPhrases(await (await fetch("/e2e/phrases")).json());
    return true;
  }
  async readTextResources() {
    return {};
  }
}
class FixtureRunning extends Running {
  componentDidMount() {
    this.focusDiagnostics();
    void this.refreshProlificAccess();
  }
}
const noOp = () => {};
export default class GroupValidation extends React.Component {
  constructor(props) {
    super(props);
    this.state = {
      user: {
        username: "e2e-scientist",
        projectList: [],
        currentExperiment: {},
      },
      prolificToken: "e2e-prolific-token",
      compiled: false,
      uploaded: false,
      settled: 0,
    };
    this.table = React.createRef();
    window.__EASYEYES_E2E__ = {
      groupValidation: true,
      repositories: { compiled: { files: {}, commits: [] } },
    };
    const auth = getAuthConfig();
    localStorage.setItem(
      "gitlab_oauth_tokens",
      JSON.stringify({
        ...auth,
        createdAt: Date.now(),
        accessToken: "fixture-gitlab-token",
        refreshToken: "fixture-refresh-token",
        expiresAt: Date.now() + 3600000,
      }),
    );
  }
  nextStepStatus() {
    return {};
  }
  compile = async (file) => {
    this.setState({ uploaded: false, compiled: false, compileWarnings: [] });
    try {
      await this.table.current.handleTable(file);
    } finally {
      this.setState((previous) => ({ settled: previous.settled + 1 }));
    }
  };
  upload = () => {
    App.prototype.handleGetNewRepo.call(
      this,
      { id: "compiled", name: "Group study", path: "group-study" },
      "https://run.invalid/group-study",
      "https://run.invalid/group-study",
    );
    this.setState({ uploaded: true, experimentStatus: "RUNNING" }, () => {
      const repository = window.__EASYEYES_E2E__.repositories.compiled;
      repository.files[".easyeyes/prolific-study-config.json"] = JSON.stringify(
        this.state.currentProlificConfig,
      );
      repository.commits.push({
        action: "upload",
        path: ".easyeyes/prolific-study-config.json",
      });
    });
  };
  render() {
    const { user, prolificToken, compiled, uploaded } = this.state;
    const functions = {
      handleReturnToStep: noOp,
      handleSetFilename: noOp,
      handleSetCompileWarnings: (compileWarnings) =>
        this.setState({ compileWarnings }),
      handleUpdateUser: (next) => this.setState({ user: next, compiled: true }),
      handleSetActivateExperiment: noOp,
      getProlificStudySubmissionDetails: noOp,
    };
    return (
      <main>
        <h1>Prolific group compile integration</h1>
        <label>
          Compile spreadsheet
          <input
            aria-label="Compile spreadsheet"
            type="file"
            onChange={(event) => this.compile(event.target.files[0])}
          />
        </label>
        <output data-testid="settled-compiles">{this.state.settled}</output>
        <button
          onClick={() =>
            this.setState({ prolificToken: "changed-account-token" })
          }
        >
          Change account
        </button>
        <section className="step-table">
          <FixtureTable
            ref={this.table}
            user={user}
            prolificToken={prolificToken}
            resourceCatalog={settledResourceCatalog(readyResourceListings())}
            resources={{}}
            resourcesLoaded
            functions={functions}
            activeExperiment="new"
            scrollToCurrentStep={noOp}
          />
        </section>
        {compiled && !uploaded && (
          <button onClick={this.upload}>
            Complete fixture upload and activation
          </button>
        )}
        {uploaded && (
          <section data-testid="running-actions">
            <FixtureRunning
              user={user}
              prolificToken={prolificToken}
              activeExperiment={this.state.activeExperiment}
              projectName={this.state.projectName}
              currentProlificConfig={this.state.currentProlificConfig}
              experimentStatus="RUNNING"
              viewingPreviousExperiment={false}
              previousExperimentViewed={{}}
              functions={functions}
              compileWarnings={this.state.compileWarnings}
              scrollToCurrentStep={noOp}
            />
          </section>
        )}
      </main>
    );
  }
}
