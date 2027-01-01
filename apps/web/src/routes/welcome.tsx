import {
  createFileRoute,
  redirect,
  useLocation,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";
import { useState } from "react";
import { EnvironmentId, ProviderInstanceId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import * as Option from "effect/Option";

import { NoProjectsHero } from "../components/NoProjectsHero";
import { DesktopSignInStep } from "../components/onboarding/DesktopSignInStep";
import { WelcomePage } from "../components/onboarding/WelcomePage";
import { useNewThreadHandler } from "../hooks/useHandleNewThread";
import { useEnvironments, usePrimaryEnvironmentId } from "../state/environments";

const decodeEnvironmentId = Schema.decodeOption(EnvironmentId);
const decodeProviderInstanceId = Schema.decodeUnknownOption(ProviderInstanceId);

declare module "@tanstack/react-router" {
  interface HistoryState {
    welcomeFromAbout?: boolean;
  }
}

export const Route = createFileRoute("/welcome")({
  beforeLoad: ({ context }) => {
    const { authGateState } = context;
    if (authGateState.status !== "authenticated" && authGateState.status !== "hosted-static") {
      throw redirect({ to: "/pair", replace: true });
    }
  },
  // `setup` names an agent to start setting up, as a chat banner's Set up button asks.
  validateSearch: (
    raw: Record<string, unknown>,
  ): { setup?: ProviderInstanceId | undefined; replay?: 1 } =>
    raw.replay === 1 || raw.replay === "1"
      ? { replay: 1 }
      : { setup: Option.getOrUndefined(decodeProviderInstanceId(raw.setup)) },
  component: WelcomeRouteView,
});

function WelcomeRouteView() {
  const navigate = useNavigate();
  const router = useRouter();
  const hash = useLocation({ select: (location) => location.hash });
  const { setup: setupInstanceId, replay: replayParam } = Route.useSearch();
  const replay = replayParam === 1;
  const reviewProjects = !replay && hash.startsWith("projects:");
  const resumeAgents = !replay && hash.startsWith("agents:");
  // Sign-in and project import shortcuts carry the computer they were opened for.
  const resumeEnvironmentId =
    resumeAgents || reviewProjects
      ? Option.getOrUndefined(decodeEnvironmentId(hash.slice(hash.indexOf(":") + 1)))
      : undefined;
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const { environments, isReady } = useEnvironments();
  // Trust the id only once the catalog has it.
  const waitingForCatalog =
    !isReady && (resumeEnvironmentId !== undefined || primaryEnvironmentId === null);
  const resumeKnown =
    resumeEnvironmentId !== undefined &&
    environments.some((environment) => environment.environmentId === resumeEnvironmentId);
  // An import shortcut must never silently switch to a different computer.
  const environmentId =
    (resumeKnown ? resumeEnvironmentId : undefined) ??
    (reviewProjects ? null : primaryEnvironmentId);
  // A Set up asked for one computer never starts on another.
  const setupForEnvironment = resumeAgents && !resumeKnown ? undefined : setupInstanceId;
  // The root can remount this pending outlet after navigation; do not reopen setup.
  const isWelcomeRoute = useLocation({ select: ({ pathname }) => /^\/welcome\/?$/.test(pathname) });
  const [dismissed, setDismissed] = useState(false);
  const openNewThread = useNewThreadHandler();
  if (waitingForCatalog) return null;
  if (environmentId === null || !isWelcomeRoute || dismissed) return <NoProjectsHero />;
  if (replay) {
    const leave = () => {
      if (router.state.location.state.welcomeFromAbout && router.history.canGoBack()) {
        router.history.back();
      } else {
        void navigate({ to: "/", replace: true });
      }
    };
    return (
      <WelcomePage
        key={`replay:${environmentId}`}
        environmentId={environmentId}
        replay
        onCancel={leave}
        onDone={leave}
      />
    );
  }
  return (
    // Plain first-run setup only: a shortcut into one part of setup goes straight there.
    <DesktopSignInStep enabled={!reviewProjects && !resumeAgents && setupInstanceId === undefined}>
      <WelcomePage
        key={environmentId}
        environmentId={environmentId}
        reviewProjects={reviewProjects}
        setupInstanceId={setupForEnvironment}
        onCancel={
          reviewProjects
            ? () => void navigate({ to: "/settings/projects", replace: true })
            : undefined
        }
        onDone={async (projectRef) => {
          setDismissed(true);
          if (projectRef !== undefined) {
            await openNewThread(projectRef, { replace: true }).catch(() =>
              navigate({ to: "/", replace: true }),
            );
            return;
          }
          await navigate({ to: "/", replace: true });
        }}
      />
    </DesktopSignInStep>
  );
}
