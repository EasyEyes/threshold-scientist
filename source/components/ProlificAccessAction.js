import React, {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Swal from "sweetalert2";

async function accessRequest(endpoint, token, body, signal) {
  const response = await fetch(`/.netlify/functions/${endpoint}`, {
    method: "POST",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      authorization: `Token ${token}`,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.any([signal, AbortSignal.timeout(25000)]),
  });
  if (response.status === 401) return { status: "invalid_token" };
  if (!response.ok) throw new Error("Prolific access is unavailable");
  return response.json();
}

const requestResultAlerts = new Map([
  [
    "accepted",
    {
      icon: "success",
      title: "Request accepted",
      text: "Request accepted for email delivery. Recheck your access after you join the workspace.",
    },
  ],
  [
    "delivery_unconfirmed",
    {
      icon: "warning",
      title: "Email delivery could not be confirmed",
      text: "Check with the project owner before sending another request.",
    },
  ],
  [
    "member",
    {
      icon: "info",
      title: "You already have workspace access",
      text: "You can create your Prolific study once the access check finishes.",
    },
  ],
  [
    "invalid_token",
    {
      icon: "error",
      title: "Prolific API token rejected",
      text: "Update your Prolific API token in EasyEyes and recheck access.",
    },
  ],
]);

const requestFailureAlert = {
  icon: "error",
  title: "Request could not be confirmed",
  text: "Try again.",
};

function ProlificAccessDialog({ access, token, close, recheck }) {
  const sendRequestLabel = "Send request";
  const dialog = useRef(null);
  const pending = useRef(null);
  const titleId = useId();
  const [note, setNote] = useState("");
  const [status, setStatus] = useState("idle");

  useLayoutEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => {
      pending.current?.abort();
      element.close();
    };
  }, []);

  const dismiss = () => {
    pending.current?.abort();
    close();
  };

  const submit = async (event) => {
    event.preventDefault();
    if (pending.current || status === "delivery_unconfirmed") return;
    const controller = new AbortController();
    pending.current = controller;
    setStatus("sending");
    try {
      const result = await accessRequest(
        "prolific-access-request",
        token,
        { projectId: access.projectId, note },
        controller.signal,
      ).catch(() => null);
      if (controller.signal.aborted) return;

      const outcome = result?.status;
      const alert = requestResultAlerts.get(outcome) ?? requestFailureAlert;
      dialog.current.close();

      if (outcome === "accepted") {
        dismiss();
        void Swal.fire(alert);
        return;
      }
      if (outcome === "member" || outcome === "invalid_token") {
        recheck();
        void Swal.fire(alert);
        return;
      }

      await Swal.fire(alert);
      if (!controller.signal.aborted) {
        setStatus(outcome === "delivery_unconfirmed" ? outcome : "idle");
        dialog.current.showModal();
      }
    } finally {
      pending.current = null;
    }
  };

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      className="prolific-access-dialog"
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
    >
      <h2 id={titleId}>Request Prolific project access</h2>
      <p>
        Prolific couldn’t create your study. Either your account isn’t a member
        of the selected project, or the project ID is wrong.
      </p>
      <p className="popup-id-line">_prolific1ProjectID {access.projectId}</p>
      <p>
        Check the ID in your spreadsheet. If it is correct, ask the project
        owner to add your Prolific account (denis.pelli@easyeyes.app) to the
        project. You’re prolific account is {access.requesterEmail}.
      </p>
      <p>
        Or you can use this form to request access. Add a note if you’d like,
        then click <strong>{sendRequestLabel}</strong>.
      </p>
      <p>Once you have access, try compiling the study again.</p>
      <form onSubmit={submit}>
        <label>
          Optional note
          <textarea
            value={note}
            onChange={(event) => setNote(event.target.value)}
            maxLength={1000}
            rows={4}
            readOnly={status !== "idle"}
          />
        </label>
        <p aria-live="polite">{status === "sending" && "Sending request…"}</p>
        <div className="prolific-access-dialog-buttons">
          {status !== "delivery_unconfirmed" && (
            <button
              type="submit"
              className="btn-ee btn-ee-primary"
              disabled={status === "sending"}
            >
              {sendRequestLabel}
            </button>
          )}
          <button type="button" className="btn-ee" onClick={dismiss}>
            Close
          </button>
        </div>
      </form>
    </dialog>
  );
}

export function ProlificAccessAction({
  user,
  repositoryId,
  projectId,
  token,
  studyState,
  readStudyId,
  openStudy,
  children,
}) {
  const [attempt, setAttempt] = useState(0);
  const [lookup, setLookup] = useState(null);
  const [dialogContext, setDialogContext] = useState(null);
  const context = useMemo(
    () => ({ repositoryId, projectId, token, attempt, user }),
    [repositoryId, projectId, token, attempt, user],
  );

  useEffect(() => {
    if (!context.projectId) return;
    const controller = new AbortController();
    const check = async () => {
      try {
        const studyId = await readStudyId(context.user, context.repositoryId);
        if (controller.signal.aborted) return;
        const result = studyId
          ? { status: "existing", studyId }
          : await accessRequest(
              "prolific-access",
              context.token,
              { projectId: context.projectId },
              controller.signal,
            );
        if (!controller.signal.aborted) setLookup({ context, result });
      } catch {
        if (!controller.signal.aborted) {
          setLookup({ context, result: { status: "unavailable" } });
        }
      }
    };
    void check();
    return () => controller.abort();
  }, [context, readStudyId]);

  if (studyState !== "idle" || !projectId) return children;

  const access = lookup?.context === context ? lookup.result : null;
  if (!access) return <span role="status">Checking Prolific access…</span>;
  if (["member", "outside", "disabled"].includes(access.status))
    return children;
  if (access.status === "existing") {
    return (
      <button
        className="button-green button-large-font"
        onClick={() => openStudy(access.studyId)}
      >
        Open Prolific study
      </button>
    );
  }

  const recheck = () => {
    setDialogContext(null);
    setAttempt((previous) => previous + 1);
  };
  const canRequest =
    access.status === "nonmember" &&
    access.projectId === projectId &&
    typeof access.requesterEmail === "string" &&
    typeof access.ownerEmail === "string";

  return (
    <div className="prolific-access-controls">
      {canRequest ? (
        <button
          className="button-green button-large-font"
          onClick={() => setDialogContext(context)}
        >
          Request project access to create Prolific study
        </button>
      ) : (
        <span role="status">
          {access.status === "invalid_token"
            ? "Update your Prolific API token in EasyEyes and recheck access."
            : "We couldn’t verify your Prolific project access. If this continues, contact EasyEyes team."}
        </span>
      )}
      <button className="button-grey button-small" onClick={recheck}>
        Recheck Prolific access
      </button>
      {canRequest && dialogContext === context && (
        <ProlificAccessDialog
          access={access}
          token={token}
          close={() => setDialogContext(null)}
          recheck={recheck}
        />
      )}
    </div>
  );
}
