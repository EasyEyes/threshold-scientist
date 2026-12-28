import { createOrUpdateProlificToken } from "./components/prolificToken";
import React, { Component } from "react";
import Swal from "sweetalert2";

import { DEFAULT_EXPERIMENT_LANGUAGE } from "../threshold/preprocess/gitlabUtils";
import { compatibilityRequirements as globalCompatibilityReq } from "../threshold/preprocess/global";
import { displayExperimentNeedsPopup } from "./components/ExperimentNeeds";
import { durations } from "../threshold/preprocess/getDuration";
import { Question } from "./components";
import { isEmptyRepository } from "./repositoryState";
import StudyStages from "./components/StudyStages";
import StudyUrl from "./components/StudyUrl";

import "./css/StatusLines.scss";

export default class StatusLines extends Component {
  constructor(props) {
    super(props);

    this.popToUploadProlificToken = this.popToUploadProlificToken.bind(this);
    this.handleSignOut = this.handleSignOut.bind(this);
    // On the Run page: whether the scientist has opened or closed the two
    // account lines. null until the summary is clicked.
    this.state = { accountsOpen: null };
  }

  async handleSignOut() {
    // Show confirmation dialog
    const result = await Swal.fire({
      title: "Sign Out from Pavlovia?",
      text: "You will need to log in again to compile experiments.",
      icon: "warning",
      showCancelButton: true,
      confirmButtonText: "Yes, sign out",
      cancelButtonText: "Cancel",
      confirmButtonColor: "#d33",
    });

    if (result.isConfirmed) {
      try {
        console.log("🚪 Signing out from Pavlovia...");

        // First, set a flag in sessionStorage BEFORE clearing anything
        // This prevents auto-login from happening during the redirect
        sessionStorage.setItem("signing_out", "true");

        // Clear tokens from localStorage
        const { clearTokensFromStorage } = await import(
          "../threshold/preprocess/auth/storage"
        );
        clearTokensFromStorage();

        // Clear in-memory token
        const { tempAccessToken } = await import(
          "../threshold/preprocess/global"
        );
        tempAccessToken.t = undefined;

        // Clear any other localStorage items related to authentication
        localStorage.removeItem("gitlab_oauth_tokens");

        // Clear sessionStorage EXCEPT for the signing_out flag
        const signingOut = sessionStorage.getItem("signing_out");
        sessionStorage.clear();
        if (signingOut) {
          sessionStorage.setItem("signing_out", signingOut);
        }

        console.log("✅ All tokens and session data cleared");

        // Immediately redirect to URL with auto_sign_in=false
        // No delay - this prevents auto-login from triggering
        const cleanUrl = window.location.pathname; // e.g., "/compiler/"
        const redirectUrl = `${cleanUrl}?auto_sign_in=false`;
        console.log("🔄 Redirecting to:", redirectUrl);
        window.location.href = redirectUrl;
      } catch (error) {
        console.error("Error during sign out:", error);
        sessionStorage.removeItem("signing_out");
        Swal.fire({
          title: "Error",
          text: "Failed to sign out. Please try again.",
        });
      }
    }
  }

  isLineActivated(step) {
    return this.props.completedSteps.includes(step);
  }

  async componentDidMount() {
    if (this.props.profileStatement === "Loading ..." && !process.env.debug)
      await this.props.functions.getprofileStatement();
  }

  popToUploadProlificToken() {
    Swal.fire({
      title: "Paste Prolific token string here",
      html:
        '<input id="prolific-token-text-input" class="swal2-input">' +
        `<div style="margin-top: 20px;">  Prolific integration requires that you get a 
    token from the Prolific website and save it in your Pavlovia account. 
    When you log into your Prolific account, you'll see a blue navigation bar on the left of the screen. 
    At the bottom, click "Settings". On the Settings page, scroll down to the bottom, 
    and click the "Go to API token page" button. There, hit the "Create API token" 
    and "Copy" buttons to copy the Prolific token. Then paste that token into the text box above, 
    and click "Save". Your Pavlovia account will retain this link to your Prolific account, 
    offering tight EasyEyes integration. 
    You can change it at any time by using the "Change Prolific acct." button.</div>`,
      inputAttributes: {
        autocapitalize: "off",
      },
      showCancelButton: true,
      confirmButtonText: "Save",
      cancelButtonText: "Cancel",
      customClass: {
        confirmButton: "btn-success-prolific-token",
      },
      showLoaderOnConfirm: true,
      didOpen: () => {
        document
          .querySelector(".btn-success-prolific-token")
          .setAttribute("disabled", true);
        const textElement = document.getElementById(
          "prolific-token-text-input",
        );
        textElement.addEventListener("keyup", () => {
          if (textElement.value === "") {
            document
              .querySelector(".btn-success-prolific-token")
              .setAttribute("disabled", true);
          } else {
            document.querySelector(
              ".btn-success-prolific-token",
            ).disabled = false;
          }
        });
      },
      preConfirm: async () => {
        const token = document.getElementById(
          "prolific-token-text-input",
        ).value;
        await createOrUpdateProlificToken(this.props.user, token);
        return token;
      },
      allowOutsideClick: () => !Swal.isLoading(),
    }).then((result) => {
      if (result.isConfirmed) {
        this.props.functions.handleUploadProlificToken(result.value);
        Swal.fire({
          title: "Success!",
          text: "Your Prolific token has been uploaded",
          icon: "success",
          confirmButtonText: "OK",
        });
      }
    });
  }

  getExperimentStatus = (status) => {
    if (status === "RUNNING") {
      return "RUNNING MODE. Study ready to run online.";
    } else if (status === "INACTIVE") {
      return "INACTIVE. Go to Pavlovia to assign credits and set RUNNING mode, or to set PILOTING mode and Pilot the study there.";
    } else {
      return "PILOTING MODE. Use Pavlovia’s Pilot button to run here.";
    }
  };

  render() {
    const {
      activeExperiment,
      previousExperimentViewed: {
        originalFileName,
        previousExperimentStatus,
        previousCompatibilityRequirements,
        previousExperimentDuration,
        previousExperimentLanguage,
        previousExperimentPhrasesColumnName,
        previousRecruitmentInformation,
        previousProlificConfig,
      },
      // currentStep,
      // completedSteps,
      // futureSteps,
      user,
      prolificToken,
      prolificAccount,
      filename,
      projectName,
      experimentStatus,
      functions,
      // compatibilityRequirements,
      // compatibilityLanguage,
      prolificStudyStatus,
      profileStatement,
      newRepo,
      currentStep,
    } = this.props;
    const viewingPreviousExperiment =
      activeExperiment !== "new" && activeExperiment !== newRepo;
    const repositoryIsEmpty =
      viewingPreviousExperiment && isEmptyRepository(activeExperiment);

    const showExperimentURL =
      !repositoryIsEmpty &&
      (!!(user && projectName && experimentStatus === "RUNNING") ||
        (viewingPreviousExperiment && previousExperimentStatus === "RUNNING"));
    const effectiveProjectNameLowerCase = viewingPreviousExperiment
      ? activeExperiment.name
      : projectName;
    const hasRecruitmentService = viewingPreviousExperiment
      ? previousRecruitmentInformation?.recruitmentServiceName != null
      : !!user?.currentExperiment?.participantRecruitmentServiceName;

    const effectiveUsingProlificWorkspace =
      viewingPreviousExperiment && hasRecruitmentService
        ? previousRecruitmentInformation?.recruitmentProlificWorkspace
        : user?.currentExperiment?.prolificWorkspaceModeBool;

    // Shown below _language only when the spreadsheet assigned it.
    const phrasesColumnName = (
      (viewingPreviousExperiment
        ? previousExperimentPhrasesColumnName
        : user?.currentExperiment?._phrasesColumnName) ?? ""
    )
      .toString()
      .trim();

    // The name of the Prolific study, as EasyEyes names it when it creates
    // one (prolificIntegration.js): _online1InternalName if the spreadsheet
    // sets it, otherwise the name of the Pavlovia repository. Most
    // scientists do not know the two names are the same, so the Run page
    // shows the name under Prolific too, to find the study there later.
    const prolificInternalName = (
      (viewingPreviousExperiment
        ? previousProlificConfig?._online1InternalName
        : user?.currentExperiment?._online1InternalName) ?? ""
    )
      .toString()
      .trim();
    const prolificStudyName =
      prolificInternalName || effectiveProjectNameLowerCase || "";

    // A file has been chosen, or a compiled study is open.
    const studyChosen = !!filename || viewingPreviousExperiment;
    // The Run page: one study is showing (same test as the title in App.js).
    const onRunPage = viewingPreviousExperiment || currentStep === "running";
    // The account lines are folded away on the Run page. They start open
    // only when Prolific still needs something from the scientist (no token
    // yet, or a token that failed), so that nothing asking for action is
    // hidden. After a click on the summary, the scientist's choice holds.
    const accountsNeedAttention = !prolificToken || prolificAccount === null;
    const accountsOpen = this.state.accountsOpen ?? accountsNeedAttention;
    const studyUrl =
      showExperimentURL && user
        ? `https://run.pavlovia.org/${user.username}/${effectiveProjectNameLowerCase}`
        : "";
    const openCompatibility = () =>
      displayExperimentNeedsPopup(
        previousCompatibilityRequirements,
        functions.handleSetCompatibilityLanguage,
        viewingPreviousExperiment,
      );

    const prolificTokenHelp = (
      <Question
        title={"Change Prolific token"}
        text={`
                        <p>Clicking this button lets you update the Prolific API token that connects EasyEyes to your Prolific account. This token is stored in your Pavlovia account and is used to create and manage Prolific studies automatically. Use this button if you want to:
                        <ul>
                          <li>switch to a different Prolific account (e.g., personal vs. institutional)</li>
                          <li>replace a token that has expired or been revoked</li>
                          <li>fix connection errors when creating Prolific studies</li>
                          <li>update your security credentials</li>
                        </ul>
                        </p>
                        <p><strong>1. Get a new token:</strong><br/>
                        Log in to Prolific → Settings (blue sidebar) → Go to API token page → create and copy a new token.
                        </p>
                        <p><strong>2. Then click this button,</strong> and paste in the token when prompted.</p>
                        <p><strong>Note:</strong> This does not change your Prolific account. It only affects the connection token used by EasyEyes.</p>
                      `}
      />
    );
    return (
      <>
        <ul
          className={
            "status-lines" +
            (onRunPage ? " accounts-collapsible" : "") +
            (onRunPage && accountsOpen ? " accounts-open" : "")
          }
          style={{ marginBottom: "8px" }}
        >
          {/* On the Run page the first row holds the way back to the Compiler
              page (it does what the New button used to do) and, at its right,
              a summary of the two accounts. The account lines themselves are
              folded away there; a click on the summary opens and closes
              them. */}
          {onRunPage && (
            <li className="back-line">
              <button
                type="button"
                className="back-to-compiler"
                onClick={() => functions.handleSetActivateExperiment("REFRESH")}
              >
                <i className="bi bi-arrow-left" aria-hidden="true"></i>
                <span>Back to Compiler page</span>
              </button>
              {user && (
                <button
                  type="button"
                  className="accounts-toggle"
                  aria-expanded={accountsOpen}
                  onClick={() => this.setState({ accountsOpen: !accountsOpen })}
                >
                  <i className="bi bi-person-circle" aria-hidden="true"></i>
                  <span className="visually-hidden">Accounts: </span>
                  <span className="accounts-toggle-part">
                    <span className="accounts-toggle-label">Pavlovia</span>{" "}
                    <span className="accounts-toggle-value">
                      {user.username}
                    </span>
                  </span>{" "}
                  {prolificAccount && (
                    <>
                      <span className="accounts-toggle-dot" aria-hidden="true">
                        ·
                      </span>
                      <span className="accounts-toggle-part">
                        <span className="accounts-toggle-label">Prolific</span>{" "}
                        <span className="accounts-toggle-value">
                          {prolificAccount.email}
                        </span>
                      </span>
                    </>
                  )}
                  <i
                    className={
                      "bi accounts-toggle-chevron " +
                      (accountsOpen ? "bi-chevron-up" : "bi-chevron-down")
                    }
                    aria-hidden="true"
                  ></i>
                </button>
              )}
            </li>
          )}
          <StatusLine
            activated={!!user}
            title={"Pavlovia account"}
            className="pavlovia-account-status"
            content={
              user ? (
                <>
                  <span className="pavlovia-account-name">
                    <img
                      className="pavlovia-avatar"
                      src={user.avatar_url}
                      alt="Pavlovia Avatar"
                      style={{
                        height: "18px",
                        width: "18px",
                      }}
                    ></img>
                    {user.name} ({user.username})
                  </span>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "0.3rem",
                    }}
                  >
                    <button
                      className="button-small button-grey"
                      style={{
                        color: "#FFFFFF",
                        textShadow: "0 0 0 #FFFFFF",
                      }}
                      onClick={this.handleSignOut}
                    >
                      Log out of Pavlovia
                    </button>
                    <Question
                      title={"Why log out of Pavlovia?"}
                      text={`
                        <p>Logging out disconnects your current Pavlovia session from EasyEyes and clears login data from this browser. Your Pavlovia experiments, data, settings, and files are not affected. After logging out, you'll return to the login screen and you'll need to log in again to use EasyEyes. Use this if you want to:
                        <ul>
                          <li>switch to a different Pavlovia account</li>
                          <li>finish your session and log out securely</li>
                          <li>fix login or authentication issues</li>
                        </ul>
                        </p>
                      `}
                    />
                  </div>
                </>
              ) : (
                "Unconnected"
              )
            }
          />

          <StatusLine
            activated={!!user}
            title={"Prolific account"}
            content={
              user ? (
                <>
                  {(prolificToken || prolificAccount === null) && (
                    <span className="status-line-content prolific-account">
                      {prolificAccount
                        ? `${prolificAccount.name} (${prolificAccount.email})`
                        : prolificAccount === null
                        ? "Failed to connect, please check if your Prolific token is correct."
                        : ""}
                    </span>
                  )}
                  {prolificToken ? (
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "0.3rem",
                      }}
                    >
                      <button
                        className="button-small button-grey"
                        style={{
                          color: "#FFFFFF",
                          textShadow: "0 0 0 #FFFFFF",
                        }}
                        onClick={async () => {
                          this.popToUploadProlificToken();
                        }}
                      >
                        Change Prolific token
                      </button>
                      {prolificTokenHelp}
                    </div>
                  ) : (
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "0.3rem",
                      }}
                    >
                      <button
                        className="button-small button-grey"
                        onClick={async (e) => {
                          // change this button class to button-wait
                          e.target.classList.add("button-wait");
                          this.popToUploadProlificToken();
                        }}
                      >
                        Connect to Prolific
                      </button>
                      {prolificTokenHelp}
                    </div>
                  )}
                </>
              ) : (
                "Please connect to Pavlovia first"
              )
            }
          />
        </ul>
        {/* The study's own facts, under the accounts and above the gray box:
            Device compatibility, URL, Sound profiles. Each has a small gray
            label over its value. Compatibility comes first: it matters to the
            scientist as much as the accounts do. Its label is green, with a
            small computer before it and a chevron after, to say that it
            opens; a click anywhere on the label or the statement opens the
            full statement. */}
        {studyChosen && (
          <ul className="study-facts">
            <li className="study-fact compatibility-status">
              <button
                type="button"
                className="compat-open"
                onClick={openCompatibility}
              >
                <span className="fact-title">
                  <i className="bi bi-laptop" aria-hidden="true"></i>
                  <span className="fact-title-text">Device compatibility</span>
                  <i
                    className="bi bi-chevron-right compat-chevron"
                    aria-hidden="true"
                  ></i>
                </span>
                <span className="fact-content experiment-needs">
                  {viewingPreviousExperiment
                    ? previousCompatibilityRequirements
                    : globalCompatibilityReq.t}
                </span>
              </button>
            </li>
            {studyUrl && (
              <li className="study-fact study-url-status">
                <span className="fact-title">
                  <i className="bi bi-link-45deg" aria-hidden="true"></i>
                  <span className="fact-title-text">URL</span>
                </span>
                <span className="fact-content">
                  <StudyUrl url={studyUrl} />
                </span>
              </li>
            )}
            {showExperimentURL && (
              <li className="study-fact sound-profiles-status">
                <span className="fact-title">
                  <span className="fact-title-text">Sound profiles</span>
                </span>
                <span className="fact-content">{profileStatement}</span>
              </li>
            )}
          </ul>
        )}
        {/* Then the gray box: the study's three stages (Spreadsheet, Pavlovia
            repository, Prolific online recruiter). */}
        {studyChosen && (
          <StudyStages
            file={viewingPreviousExperiment ? originalFileName : filename}
            language={
              viewingPreviousExperiment
                ? previousExperimentLanguage || DEFAULT_EXPERIMENT_LANGUAGE
                : user?.currentExperiment?._language ||
                  DEFAULT_EXPERIMENT_LANGUAGE
            }
            phrasesColumnName={phrasesColumnName}
            minutes={
              viewingPreviousExperiment
                ? previousExperimentDuration
                : user && filename && experimentStatus === "RUNNING"
                ? durations.durationForStatusline
                : ""
            }
            pavlovia={
              viewingPreviousExperiment
                ? this.getExperimentStatus(previousExperimentStatus)
                : user && filename && projectName
                ? this.getExperimentStatus(experimentStatus)
                : ""
            }
            pavloviaRunning={
              viewingPreviousExperiment
                ? previousExperimentStatus === "RUNNING"
                : experimentStatus === "RUNNING"
            }
            repoName={effectiveProjectNameLowerCase || ""}
            prolific={showExperimentURL ? prolificStudyStatus : ""}
            prolificName={prolificStudyName}
          />
        )}
      </>
    );
  }
}

class StatusLine extends Component {
  constructor(props) {
    super(props);
  }

  render() {
    const { activated, title, content, className } = this.props;

    return (
      <li
        className={`status-line ${
          activated ? "status-line-activated" : "status-line-inactivated"
        } ${className || ""}`}
      >
        <span className="line-title">{title}:</span>
        {/* <span>: </span> */}
        <span className="line-content">{content}</span>
      </li>
    );
  }
}
