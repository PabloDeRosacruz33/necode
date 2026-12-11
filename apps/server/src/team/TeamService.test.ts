import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  AuthFilesystemReadScope,
  AuthOrchestrationReadScope,
  TEAM_OWNER_MEMBER_ID,
  ThreadId,
  teamMemberSubject,
} from "@t3tools/contracts";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as TeamService from "./TeamService.ts";

const TeamTestLayer = TeamService.layer.pipe(
  Layer.provideMerge(
    EnvironmentAuth.layer.pipe(
      Layer.provide(ManagedPolicy.layerTest()),
      Layer.provideMerge(SqlitePersistence.layerMemory),
      Layer.provide(ServerSecretStore.layer),
      Layer.provide(ServerEnvironment.layerIdentity),
      Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "necode-team-test-" })),
    ),
  ),
);

const requestMetadata = { deviceType: "mobile" as const, os: "iOS" };

const bearer = (token: string) =>
  ({ cookies: {}, headers: { authorization: `Bearer ${token}` } }) as unknown as Parameters<
    EnvironmentAuth.EnvironmentAuth["Service"]["authenticateHttpRequest"]
  >[0];

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))("TeamService", (it) => {
  it.effect("starts with the host owner", () =>
    Effect.gen(function* () {
      const team = yield* TeamService.TeamService;
      const members = yield* team.listMembers;
      expect(members.map((member) => [member.memberId, member.role])).toEqual([
        [TEAM_OWNER_MEMBER_ID, "owner"],
      ]);
    }).pipe(Effect.provide(TeamTestLayer)),
  );

  it.effect("binds an invite's sessions to the member and scopes them by role", () =>
    Effect.gen(function* () {
      const team = yield* TeamService.TeamService;
      const auth = yield* EnvironmentAuth.EnvironmentAuth;

      const invited = yield* team.invite({ name: "Ana", role: "viewer" });
      const exchanged = yield* auth.exchangeBootstrapCredentialForAccessToken(
        invited.credential.credential,
        undefined,
        requestMetadata,
      );

      const verified = yield* auth.authenticateHttpRequest(bearer(exchanged.access_token));
      expect(verified.subject).toBe(teamMemberSubject(invited.member.memberId));
      expect([...verified.scopes]).toEqual([AuthOrchestrationReadScope]);
      expect((yield* team.listMembers).map((member) => member.name)).toContain("Ana");
    }).pipe(Effect.provide(TeamTestLayer)),
  );

  it.effect("gives sessions paired before a scope existed what the member's role grants now", () =>
    Effect.gen(function* () {
      const team = yield* TeamService.TeamService;
      const auth = yield* EnvironmentAuth.EnvironmentAuth;
      const sql = yield* SqlClient.SqlClient;

      const invited = yield* team.invite({ name: "Roi", role: "member" });
      const exchanged = yield* auth.exchangeBootstrapCredentialForAccessToken(
        invited.credential.credential,
        undefined,
        requestMetadata,
      );
      // What sessions paired before the October 2026 merge stored.
      yield* sql`
        UPDATE auth_sessions
        SET scopes = '["orchestration:read","orchestration:operate","terminal:operate","review:write","relay:read"]'
        WHERE subject = ${teamMemberSubject(invited.member.memberId)}
      `;
      const before = yield* auth.authenticateHttpRequest(bearer(exchanged.access_token));
      expect(before.scopes).not.toContain(AuthFilesystemReadScope);

      // The next server start realigns them.
      yield* TeamService.make;
      const after = yield* auth.authenticateHttpRequest(bearer(exchanged.access_token));
      expect(after.scopes).toContain(AuthFilesystemReadScope);
    }).pipe(Effect.provide(TeamTestLayer)),
  );

  it.effect("removing a member revokes their sessions and unused invites", () =>
    Effect.gen(function* () {
      const team = yield* TeamService.TeamService;
      const auth = yield* EnvironmentAuth.EnvironmentAuth;

      const used = yield* team.invite({ name: "Luis", role: "member" });
      const exchanged = yield* auth.exchangeBootstrapCredentialForAccessToken(
        used.credential.credential,
        undefined,
        requestMetadata,
      );

      expect(yield* team.revokeMember(used.member.memberId)).toBe(true);

      const subject = teamMemberSubject(used.member.memberId);
      expect((yield* auth.listSessions()).some((entry) => entry.subject === subject)).toBe(false);
      const rejected = yield* Effect.flip(
        auth.authenticateHttpRequest(bearer(exchanged.access_token)),
      );
      expect(rejected).toBeDefined();
      const links = yield* auth.listPairingLinks();
      expect(links.some((link) => link.subject === teamMemberSubject(used.member.memberId))).toBe(
        false,
      );
      expect(
        (yield* team.listMembers).some((member) => member.memberId === used.member.memberId),
      ).toBe(false);
    }).pipe(Effect.provide(TeamTestLayer)),
  );

  it.effect("refuses to remove the owner", () =>
    Effect.gen(function* () {
      const team = yield* TeamService.TeamService;
      const error = yield* Effect.flip(team.revokeMember(TEAM_OWNER_MEMBER_ID));
      expect(error.message).toContain("owner");
    }).pipe(Effect.provide(TeamTestLayer)),
  );

  it.effect("streams presence changes live to other subscribers", () =>
    Effect.gen(function* () {
      const team = yield* TeamService.TeamService;
      const invited = yield* team.invite({ name: "Ana", role: "member" });
      const threadId = ThreadId.make("thread-live");

      // The owner is watching; Ana connects and then opens a thread.
      const updates = yield* team
        .subscribe("desktop-bootstrap")
        .pipe(Stream.take(3), Stream.runCollect, Effect.forkChild);
      yield* Effect.yieldNow;
      yield* team.connect({
        connectionId: "ana",
        subject: teamMemberSubject(invited.member.memberId),
      });
      yield* team.setViewing("ana", threadId);

      const snapshots = yield* Fiber.join(updates);
      const last = [...snapshots].at(-1)!;
      expect(last.presence).toEqual([
        { memberId: invited.member.memberId, connections: 1, viewingThreadIds: [threadId] },
      ]);
    }).pipe(Effect.provide(TeamTestLayer)),
  );

  it.effect("reports who is connected and which thread they are viewing", () =>
    Effect.gen(function* () {
      const team = yield* TeamService.TeamService;
      const invited = yield* team.invite({ name: "Ana", role: "member" });
      const subject = teamMemberSubject(invited.member.memberId);
      const threadId = ThreadId.make("thread-1");

      yield* team.connect({ connectionId: "c1", subject });
      yield* team.connect({ connectionId: "c2", subject: "desktop-bootstrap" });
      yield* team.setViewing("c1", threadId);

      const snapshot = yield* team
        .subscribe(subject)
        .pipe(Stream.runHead, Effect.map(Option.getOrThrow));
      expect(snapshot.selfMemberId).toBe(invited.member.memberId);
      expect(snapshot.presence).toEqual(
        expect.arrayContaining([
          { memberId: invited.member.memberId, connections: 1, viewingThreadIds: [threadId] },
          { memberId: TEAM_OWNER_MEMBER_ID, connections: 1, viewingThreadIds: [] },
        ]),
      );

      yield* team.disconnect("c1");
      const after = yield* team
        .subscribe(subject)
        .pipe(Stream.runHead, Effect.map(Option.getOrThrow));
      expect(after.presence.map((entry) => entry.memberId)).toEqual([TEAM_OWNER_MEMBER_ID]);
    }).pipe(Effect.provide(TeamTestLayer)),
  );

  it.effect("signs a thread's commits as whoever sent its latest message", () =>
    Effect.gen(function* () {
      const team = yield* TeamService.TeamService;
      const sql = yield* SqlClient.SqlClient;
      const roi = (yield* team.invite({ name: "Roi Mac", role: "member" })).member;

      const updated = yield* team.updateMember({
        memberId: roi.memberId,
        git: { name: "Roi", email: "roi@necora.pro" },
      });
      expect([updated.gitName, updated.gitEmail]).toEqual(["Roi", "roi@necora.pro"]);

      const message = (id: string, thread: string, author: string, at: string) => sql`
        INSERT INTO projection_thread_messages
          (message_id, thread_id, turn_id, role, text, is_streaming, created_at, updated_at, author_member_id)
        VALUES (${id}, ${thread}, NULL, 'user', 'hola', 0, ${at}, ${at}, ${author})
      `;
      yield* message("m1", "thread-1", TEAM_OWNER_MEMBER_ID, "2026-10-04T10:00:00.000Z");
      yield* message("m2", "thread-1", roi.memberId, "2026-10-04T11:00:00.000Z");
      yield* message("m3", "thread-2", TEAM_OWNER_MEMBER_ID, "2026-10-04T12:00:00.000Z");

      expect(yield* team.gitIdentityForThread("thread-1")).toEqual({
        name: "Roi",
        email: "roi@necora.pro",
      });
      // The owner set no identity: the machine's own signs.
      expect(yield* team.gitIdentityForThread("thread-2")).toBeNull();
      expect(TeamService.gitIdentityEnvironment({ name: "Roi", email: "roi@necora.pro" })).toEqual({
        GIT_AUTHOR_NAME: "Roi",
        GIT_AUTHOR_EMAIL: "roi@necora.pro",
        GIT_COMMITTER_NAME: "Roi",
        GIT_COMMITTER_EMAIL: "roi@necora.pro",
      });

      // A message sent since the v2 engine outranks the legacy projection's author.
      yield* team.recordThreadAuthor("thread-1", TEAM_OWNER_MEMBER_ID);
      expect(yield* team.latestAuthorForThread("thread-1")).toBe(TEAM_OWNER_MEMBER_ID);
      yield* team.recordThreadAuthor("thread-2", roi.memberId);
      yield* team.recordThreadAuthor("thread-1", roi.memberId);
      expect(yield* team.gitIdentityForThread("thread-2")).toEqual({
        name: "Roi",
        email: "roi@necora.pro",
      });
      expect(yield* team.latestAuthorForThread("thread-3")).toBeNull();

      yield* team.updateMember({ memberId: roi.memberId, git: null });
      expect(yield* team.gitIdentityForThread("thread-1")).toBeNull();
    }).pipe(Effect.provide(TeamTestLayer)),
  );

  it.effect("lets a person set their own git identity on all their devices", () =>
    Effect.gen(function* () {
      const team = yield* TeamService.TeamService;
      const roiMac = (yield* team.invite({ name: "Roi Mac", role: "member" })).member;
      const roiPhone = (yield* team.invite({ name: "Roi Iphone", role: "member" })).member;
      const pablo = (yield* team.invite({ name: "Pablo Mac", role: "member" })).member;

      yield* team.setOwnGitIdentity(roiMac.memberId, {
        git: { name: "Roi", email: "roi@necora.pro" },
        alsoForMyDevices: true,
      });
      const identities = () =>
        team.listMembers.pipe(
          Effect.map((members) =>
            Object.fromEntries(members.map((member) => [member.memberId, member.gitEmail ?? null])),
          ),
        );
      const afterAll = yield* identities();
      expect(afterAll[roiMac.memberId]).toBe("roi@necora.pro");
      expect(afterAll[roiPhone.memberId]).toBe("roi@necora.pro");
      expect(afterAll[pablo.memberId]).toBeNull();

      yield* team.setOwnGitIdentity(roiPhone.memberId, { git: null, alsoForMyDevices: false });
      const afterClear = yield* identities();
      expect(afterClear[roiMac.memberId]).toBe("roi@necora.pro");
      expect(afterClear[roiPhone.memberId]).toBeNull();
    }).pipe(Effect.provide(TeamTestLayer)),
  );
});
