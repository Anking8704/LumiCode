import { RegistryContext } from "@effect/atom-react";
import {
  type AdvertisedEndpoint,
  AuthStandardClientScopes,
  EnvironmentId,
  managedCapabilityDenial,
  type ManagedPolicySummary,
} from "@t3tools/contracts";
import { readPairingAppLink } from "@t3tools/shared/remote";
import type { Atom } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { render } from "../../../test/render";
import {
  AuthorizedClientsHeaderAction,
  CreatePairingLinkButton,
  PairingClientsList,
  PairingLinkListRow,
} from "./AuthorizedClientsSettings";

const localId = EnvironmentId.make("local");
const serviceId = EnvironmentId.make("service");

const state = vi.hoisted(() => ({
  primaryEnvironmentId: null as string | null,
  policiesAtom: null as unknown,
  createPairingCredential: vi.fn(),
}));

vi.mock(import("../../state/environments"), async (original) => ({
  ...(await original()),
  usePrimaryEnvironmentId: (() => state.primaryEnvironmentId) as never,
}));
vi.mock(import("../../state/server"), async (original) => {
  const [actual, { Atom }] = await Promise.all([original(), import("effect/reactivity")]);
  const policiesAtom = Atom.make<ReadonlyMap<string, ManagedPolicySummary>>(new Map());
  state.policiesAtom = policiesAtom;
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      configValueAtom: Atom.family((environmentId: EnvironmentId) =>
        Atom.make((get) => {
          const managedPolicy = get(policiesAtom).get(environmentId);
          return managedPolicy === undefined ? undefined : { managedPolicy };
        }),
      ) as never,
    },
  };
});
vi.mock(import("../../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: (() => state.createPairingCredential) as never,
}));
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  readEnvironmentScope: (() => true) as never,
}));

const remoteClientsOff: ManagedPolicySummary = {
  organization: "Example Corp",
  lockedSettings: [],
  limits: { clients: ["desktop"] },
};

function setup(policies: ReadonlyArray<readonly [EnvironmentId, ManagedPolicySummary]>) {
  state.primaryEnvironmentId = localId;
  appAtomRegistry.set(
    state.policiesAtom as Atom.Writable<ReadonlyMap<string, ManagedPolicySummary>>,
    new Map(policies),
  );
}

const renderHeader = (environmentId: EnvironmentId) =>
  render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <AuthorizedClientsHeaderAction
        environmentId={environmentId}
        onPairingLinkCreated={() => {}}
        clientSessions={null}
        isRevokingOtherClients={false}
        onRevokeOtherClients={() => {}}
        delegatableScopes={[]}
      />
    </RegistryContext.Provider>,
  );

describe("AuthorizedClientsHeaderAction", () => {
  const denial = managedCapabilityDenial(remoteClientsOff, "remoteClients")!;

  it("follows the selected service's policy, not the primary's", async () => {
    setup([[serviceId, remoteClientsOff]]);
    await using screen = await renderHeader(serviceId);

    await expect.element(screen.getByRole("group", { name: denial })).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Create link" })).toBeDisabled();
  });

  it("lets the user review phone permissions before requesting a credential", async () => {
    setup([]);
    state.createPairingCredential.mockReset();
    state.createPairingCredential.mockReturnValue(new Promise(() => {}));
    await using screen = await render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <CreatePairingLinkButton
          phone
          environmentId={localId}
          onPairingLinkCreated={() => {}}
          delegatableScopes={[...AuthStandardClientScopes]}
        />
      </RegistryContext.Provider>,
    );
    await screen.getByRole("button", { name: "Pair phone" }).click();
    await expect
      .element(screen.getByPlaceholder("e.g. Living room iPad"))
      .toHaveValue("LumiCode Mobile");
    expect(state.createPairingCredential).not.toHaveBeenCalled();
    await screen.getByRole("button", { name: "Show QR code" }).click();
    await vi.waitFor(() => expect(state.createPairingCredential).toHaveBeenCalledTimes(1));
    expect(state.createPairingCredential).toHaveBeenCalledWith(
      expect.objectContaining({ input: expect.objectContaining({ label: "LumiCode Mobile" }) }),
    );
  });

  it("creates the link when Enter is pressed in the client label field", async () => {
    setup([]);
    state.createPairingCredential.mockReset();
    state.createPairingCredential.mockReturnValue(new Promise(() => {}));
    await using screen = await render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <AuthorizedClientsHeaderAction
          environmentId={localId}
          onPairingLinkCreated={() => {}}
          clientSessions={null}
          isRevokingOtherClients={false}
          onRevokeOtherClients={() => {}}
          delegatableScopes={[...AuthStandardClientScopes]}
        />
      </RegistryContext.Provider>,
    );
    await screen.getByRole("button", { name: "Create link" }).click();
    const label = screen.getByPlaceholder("e.g. Living room iPad");
    await expect.element(label).toHaveFocus();
    await userEvent.keyboard("iPad{Enter}");

    await vi.waitFor(() => expect(state.createPairingCredential).toHaveBeenCalledTimes(1));
    expect(state.createPairingCredential).toHaveBeenCalledWith(
      expect.objectContaining({ input: expect.objectContaining({ label: "iPad" }) }),
    );
  });
});

describe("PairingClientsList", () => {
  const pairingLink = {
    id: "link-1",
    scopes: [...AuthStandardClientScopes],
    subject: "subject",
    createdAt: "2026-01-01T00:00:00.000Z",
    // Far enough out that the row never expires mid-test.
    expiresAt: "2999-01-01T00:00:00.000Z",
  };

  const renderList = (options: { endpointUrl: string | null; shareOpen: boolean }) =>
    render(
      <PairingClientsList
        servedByEnvironment={false}
        endpointUrl={options.endpointUrl}
        endpoints={[]}
        defaultEndpointKey={null}
        isLoading={false}
        pairingLinks={[pairingLink]}
        createdPairingCredentials={new Map([[pairingLink.id, "PAIRCODE"]])}
        sharedPairingLinkId={options.shareOpen ? pairingLink.id : null}
        clientSessions={[]}
        revokingPairingLinkId={null}
        revokingClientSessionId={null}
        onRevokePairingLink={() => {}}
        onRevokeClientSession={() => {}}
        canRevoke
      />,
    );

  it("switches the phone QR and clipboard link together between Wi-Fi and Tailscale", async () => {
    using write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    const lan = "http://192.168.1.5:3773";
    const vpn = "https://work.example.ts.net";
    const endpoints = [lan, vpn].map((httpBaseUrl): AdvertisedEndpoint => ({
      id: httpBaseUrl,
      label: httpBaseUrl,
      httpBaseUrl,
      wsBaseUrl: httpBaseUrl.replace(/^http/, "ws"),
      provider: { id: "desktop", label: "Desktop", kind: "core", isAddon: false },
      reachability: httpBaseUrl === lan ? "lan" : "private-network",
      source: "desktop-core",
      compatibility: { hostedHttpsApp: "unknown", desktopApp: "compatible" },
      status: "available",
    }));
    await using screen = await render(
      <PairingLinkListRow
        phone
        pairingLink={pairingLink}
        credential="PAIRCODE"
        defaultShareOpen
        servedByEnvironment={false}
        endpointUrl={null}
        endpoints={endpoints}
        defaultEndpointKey={null}
        revokingPairingLinkId={null}
        onRevoke={() => {}}
        canRevoke
      />,
    );
    const qr = screen.getByRole("img", { name: "Pairing link. Scan to open on another device" });
    await expect.element(qr).toBeVisible();
    const firstQr = qr.element().outerHTML;
    await screen.getByRole("button", { name: "Copy link", exact: true }).click();
    await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    expect(readPairingAppLink(write.mock.calls[0]![0])).toBe(lan + "/pair#token=PAIRCODE");
    await screen.getByRole("radio", { name: /work\.example\.ts\.net/ }).click();
    await vi.waitFor(() => expect(qr.element().outerHTML).not.toBe(firstQr));
    await screen.getByRole("button", { name: "Copy link", exact: true }).click();
    await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(2));
    expect(readPairingAppLink(write.mock.calls[1]![0])).toBe(vpn + "/pair#token=PAIRCODE");
    await screen.getByText("Pairing code", { exact: true }).click();
    await expect.element(screen.getByText("PAIRCODE", { exact: true })).toBeVisible();
  });

  it("confirms a copied pairing code on the button", async () => {
    using write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    await using screen = await renderList({ endpointUrl: null, shareOpen: false });

    await screen.getByRole("button", { name: "Copy code" }).click();

    await expect.element(screen.getByRole("button", { name: "Copied" })).toBeVisible();
    expect(write).toHaveBeenCalledWith("PAIRCODE");
  });

  it("confirms only the button whose value was copied", async () => {
    using _write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    await using screen = await renderList({
      endpointUrl: "http://192.168.1.5:3773",
      shareOpen: true,
    });

    await screen.getByRole("button", { name: "Copy link" }).click();

    await expect.element(screen.getByRole("button", { name: "Copied" })).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Copy code only" })).toBeVisible();
  });
});
