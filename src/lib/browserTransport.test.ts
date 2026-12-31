import { describe, expect, it } from "vitest";

import { createBrowserTransport } from "./browserTransport";
import { buildSyntheticSeedGraph } from "./syntheticSeed";
import { computeKinshipForGraph, validateGraph } from "./browserAnalysis";
import { exportGedcom } from "./gedcomExport";

const PNG_1X1 =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

const dataUrl = (mime: string, bytes: number[]) =>
  `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;

describe("Phase 1 synthetic fixture and browser transport", () => {
  it("ports the Rust seed shape and key relationships", async () => {
    const graph = buildSyntheticSeedGraph();
    expect(graph.meta.familyName).toBe("江南林氏");
    expect(graph.meta.hallName).toBe("崇本堂");
    expect(graph.meta.generationPoem).toBe("德泽延绵世，忠孝传家远");
    expect(graph.persons).toHaveLength(21);
    expect(graph.families).toHaveLength(9);
    expect(graph.familyChildren).toHaveLength(12);
    expect(graph.events).toHaveLength(6);
    expect(graph.mediaAssets).toHaveLength(0);
    expect(graph.suggestedFocalId).toBe("demo-p-17");
    expect(graph.persons.find((p) => p.id === graph.suggestedFocalId)?.givenName).toBe("绵安");
    expect(graph.familyChildren.some((fc) => fc.relationType === "heir_in")).toBe(true);
    expect(graph.families.some((f) => f.unionType === "widowed")).toBe(true);
    expect(graph.persons.find((p) => p.id === "demo-p-01")?.birthDate?.calendar).toBe("lunar");

    const transport = createBrowserTransport();
    const loaded = await transport.loadGraph();
    expect(loaded.persons.map((p) => p.id)).toEqual(graph.persons.map((p) => p.id));
  });

  it("supports search over name, alias/courtesy, branch and biography", async () => {
    const transport = createBrowserTransport();
    const byName = await transport.searchPersons("绵安");
    expect(byName.map((r) => r.person.id)).toContain("demo-p-17");
    const byCourtesy = await transport.searchPersons("润甫");
    expect(byCourtesy.map((r) => r.person.id)).toEqual(["demo-p-03"]);
    const byBranch = await transport.searchPersons("二房");
    expect(byBranch.length).toBeGreaterThan(0);
    expect(byBranch.every((r) => r.person.branchName === "二房")).toBe(true);
    const all = await transport.searchPersons("");
    expect(all).toHaveLength(21);
    expect(all[0].person.generationNum).toBe(1);
  });

  it("computes kinship using the ported BFS/relation table", async () => {
    const graph = buildSyntheticSeedGraph();
    const kin = computeKinshipForGraph(graph, "demo-p-17", "demo-p-01");
    expect(kin.connected).toBe(true);
    expect(kin.titleFromTo).toBe("曾祖父");
    expect(kin.titleToFrom).toBe("曾孙");
    expect(kin.distance).toBe(3);
    expect(kin.path.map((s) => s.relationCode)).toEqual(["F", "F", "F"]);

    const heir = computeKinshipForGraph(graph, "demo-p-12", "demo-p-06");
    expect(heir.titleFromTo).toBe("父亲（嗣亲/收养）");
    expect(heir.path[0].isNonBiological).toBe(true);
  });

  it("validates the synthetic graph and detects cycles", () => {
    const graph = buildSyntheticSeedGraph();
    const report = validateGraph(graph);
    expect(report.issues.some((i) => i.code === "ANCESTRY_CYCLE")).toBe(false);
    expect(report.errorCount).toBe(0);

    const cyclic = buildSyntheticSeedGraph();
    // turn ancestor into child of descendant -> cycle
    cyclic.familyChildren.push({
      familyId: "demo-f-09",
      childId: "demo-p-01",
      relationType: "biological",
      birthOrder: 3,
      updatedAt: 2,
      deletedAt: null,
      deviceId: "test",
    });
    const cycleReport = validateGraph(cyclic);
    expect(cycleReport.issues.some((i) => i.code === "ANCESTRY_CYCLE")).toBe(true);
  });

  it("supports browser edits, quick relations, events and media without paths", async () => {
    const transport = createBrowserTransport();
    const created = await transport.createPerson({
      surname: "林",
      givenName: "新试",
      gender: "U",
      generationNum: 4,
      isLiving: true,
    });
    expect(created.generationChar).toBe("绵");
    expect((await transport.loadGraph()).persons).toHaveLength(22);

    const updated = await transport.updatePerson({
      id: created.id,
      alias: "小试",
      avatarFileDataUrl: PNG_1X1,
      addedLifePhotoDataUrls: [PNG_1X1],
      notes: "合成测试",
    });
    expect(updated.alias).toBe("小试");
    expect(updated.avatarAssetHash).toMatch(/^[0-9a-f]{64}$/);
    expect(updated.lifePhotoHashes).toEqual([updated.avatarAssetHash]);
    expect(await transport.getMediaDataUrl(updated.avatarAssetHash!)).toBe(PNG_1X1);

    const cleared = await transport.updatePerson({ id: created.id, alias: null });
    expect(cleared.alias).toBeNull();

    const rel = await transport.addQuickRelation({
      anchorPersonId: created.id,
      kind: "spouse",
    });
    expect(rel.family.partner1Id).toBe(created.id);
    expect(rel.createdPerson.givenName).toBe("配偶");

    const child = await transport.addQuickRelation({
      anchorPersonId: created.id,
      kind: "child",
    });
    expect(child.createdPerson.generationNum).toBe(5);
    expect(child.family.id).toBe(rel.family.id);

    const ev = await transport.createEvent({
      personId: created.id,
      eventType: "other",
      title: "合成事件",
    });
    expect((await transport.loadGraph()).events).toHaveLength(7);
    await transport.deleteEvent(ev.id);
    expect((await transport.loadGraph()).events).toHaveLength(6);

    await transport.softDeletePerson(created.id);
    const afterDelete = await transport.loadGraph();
    expect(afterDelete.persons.some((p) => p.id === created.id)).toBe(false);
    expect(afterDelete.families.find((f) => f.id === rel.family.id)?.partner1Id).toBeNull();
  });

  it("rejects oversized/invalid media and desktop-only commands in browser", async () => {
    const transport = createBrowserTransport();
    await expect(
      transport.updatePerson({
        id: "demo-p-17",
        avatarFileDataUrl: "data:text/plain;base64,aGVsbG8=",
      })
    ).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(transport.resetWithSample()).rejects.toMatchObject({
      code: "BROWSER_DESKTOP_ONLY",
    });
    await expect(
      transport.createBlankGenealogy({
        familyName: "测试",
        hallName: "",
        ancestralHome: "",
        generationPoem: "",
        generationOffset: 1,
        founderSurname: "林",
        founderGivenName: "一",
      })
    ).rejects.toMatchObject({ code: "BROWSER_DESKTOP_ONLY" });
    await expect(transport.runSyncNow()).rejects.toMatchObject({
      code: "BROWSER_DESKTOP_ONLY",
    });
    await expect(transport.setSyncSecret("k", "v")).rejects.toMatchObject({
      code: "BROWSER_DESKTOP_ONLY",
    });
    await expect(transport.exportGdzToPath("/tmp/x.gdz")).rejects.toMatchObject({
      code: "BROWSER_DESKTOP_ONLY",
    });
  });

  it("matches repository quick-add semantics for full biological families and siblings", async () => {
    const transport = createBrowserTransport();
    // demo-f-04 is the heir_in parent family of demo-p-12; bump its updatedAt
    // so biological demo-f-02 must still win selection.
    await transport.updateFamily({ id: "demo-f-04", notes: "edited heir family" });
    const parents = await transport.addQuickRelation({
      anchorPersonId: "demo-p-12",
      kind: "parents",
    });
    expect(parents.createdPerson.givenName).toBe("新亲");
    expect(parents.createdPerson.gender).toBe("U");
    expect(parents.family.id).not.toBe("demo-f-02");
    expect(parents.family.id).not.toBe("demo-f-04");
    expect(parents.family.partner1Id).toBe(parents.createdPerson.id);
    expect(parents.familyChild?.childId).toBe("demo-p-12");
    expect(parents.familyChild?.relationType).toBe("adopted");
    expect(parents.familyChild?.familyId).toBe(parents.family.id);

    const siblingTransport = createBrowserTransport();
    await siblingTransport.updateFamily({ id: "demo-f-04", notes: "edited heir family" });
    const sibling = await siblingTransport.addQuickRelation({
      anchorPersonId: "demo-p-12",
      kind: "sibling",
    });
    expect(sibling.family.id).toBe("demo-f-02");
    expect(sibling.familyChild?.familyId).toBe("demo-f-02");
    expect(sibling.familyChild?.childId).toBe(sibling.createdPerson.id);
    expect(sibling.createdPerson.givenName).toBe("同辈");
  });

  it("validates image magic bytes for PNG/JPEG/GIF/WebP", async () => {
    const transport = createBrowserTransport();
    const fixtures: Array<[string, number[]]> = [
      ["image/png", [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
      ["image/jpeg", [0xff, 0xd8, 0xff, 0xe0]],
      ["image/gif", [0x47, 0x49, 0x46, 0x38, 0x39, 0x61]],
      ["image/webp", [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]],
    ];
    for (const [mime, bytes] of fixtures) {
      const url = dataUrl(mime, bytes);
      const person = await transport.updatePerson({
        id: "demo-p-17",
        avatarFileDataUrl: url,
      });
      expect(person.avatarAssetHash).toBeTruthy();
      expect(await transport.getMediaDataUrl(person.avatarAssetHash!)).toBe(url);
      const asset = (await transport.loadGraph()).mediaAssets.find(
        (m) => m.sha256 === person.avatarAssetHash
      );
      expect(asset?.mimeType).toBe(mime);
    }
    await expect(
      transport.updatePerson({
        id: "demo-p-17",
        avatarFileDataUrl: dataUrl("image/png", [104, 101, 108, 108, 111]),
      })
    ).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("updates related family timestamps before clearing spouse ids on delete", async () => {
    const transport = createBrowserTransport();
    const before = (await transport.loadGraph()).families.find((f) => f.id === "demo-f-09");
    expect(before?.partner1Id).toBe("demo-p-17");
    await transport.softDeletePerson("demo-p-17");
    const after = (await transport.loadGraph()).families.find((f) => f.id === "demo-f-09");
    expect(after?.partner1Id).toBeNull();
    expect(after?.partner2Id).toBe("demo-p-18");
    expect(after?.updatedAt).toBeGreaterThan(before?.updatedAt ?? 0);
  });

  it("excludes media from JSON snapshots and clears old in-memory media only on valid restore", async () => {
    const transport = createBrowserTransport();
    const updated = await transport.updatePerson({
      id: "demo-p-17",
      avatarFileDataUrl: PNG_1X1,
      addedLifePhotoDataUrls: [PNG_1X1],
    });
    const hash = updated.avatarAssetHash!;
    const snapshot = await transport.exportSnapshotJson();
    const parsed = JSON.parse(snapshot);
    expect(parsed.graph.mediaAssets).toEqual([]);
    expect(snapshot).not.toContain(hash);
    for (const person of parsed.graph.persons) {
      expect(person.avatarAssetHash).toBeNull();
      expect(person.lifePhotoHashes).toEqual([]);
    }

    await expect(transport.restoreSnapshotJson("{}")).rejects.toMatchObject({
      code: "VALIDATION",
    });
    expect(await transport.getMediaDataUrl(hash)).toBe(PNG_1X1);

    parsed.graph.mediaAssets = [
      {
        sha256: hash,
        filename: "avatar.png",
        mimeType: "image/png",
        sizeBytes: 1,
        caption: null,
        linkedPersonIds: ["demo-p-17"],
        linkedEventIds: [],
        updatedAt: 1,
        deviceId: "test",
      },
    ];
    parsed.graph.persons[0].avatarAssetHash = hash;
    parsed.graph.persons[0].lifePhotoHashes = [hash, "absent"];
    const summary = await transport.restoreSnapshotJson(JSON.stringify(parsed));
    expect(summary.mediaCount).toBe(0);
    const restored = await transport.loadGraph();
    expect(restored.mediaAssets).toEqual([]);
    for (const person of restored.persons) {
      expect(person.avatarAssetHash).toBeNull();
      expect(person.lifePhotoHashes).toEqual([]);
    }
    await expect(transport.getMediaDataUrl(hash)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("exports GEDCOM 7.0 with synthetic data and round-trips JSON snapshot", async () => {
    const transport = createBrowserTransport();
    const text = await transport.exportGedcomText();
    expect(text).toContain("1 GEDC\n2 VERS 7.0");
    expect(text).toContain("0 @I1@ INDI");
    expect(text).toContain("1 _RL_FAMILY_NAME 江南林氏");
    expect(text).toContain("2 _RL_REL heir_in");
    expect(text.trim().endsWith("0 TRLR")).toBe(true);
    expect(exportGedcom(buildSyntheticSeedGraph())).toBe(text);

    const snapshot = await transport.exportSnapshotJson();
    const parsed = JSON.parse(snapshot);
    expect(parsed.format).toBe("rootloom-synthetic-snapshot-v1");
    expect(parsed.syntheticOnly).toBe(true);
    await transport.createPerson({ surname: "林", givenName: "暂存" });
    expect((await transport.loadGraph()).persons).toHaveLength(22);
    const summary = await transport.restoreSnapshotJson(snapshot);
    expect(summary.personCount).toBe(21);
    expect((await transport.loadGraph()).persons).toHaveLength(21);
    await expect(transport.restoreSnapshotJson("{}")).rejects.toMatchObject({
      code: "VALIDATION",
    });
  });
});
