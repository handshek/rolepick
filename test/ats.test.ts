// Company boards on Greenhouse, Lever, Ashby and Workday: the whole list from the public API, free.
// Live: GitLab's Greenhouse page read as 200 of 243 jobs; NVIDIA's Workday page as 20 of 2000.

import { describe, expect, test } from "bun:test";
import { atsBoard, readAts } from "../src/ats.ts";
import { readBoard } from "../src/board.ts";
import { Usage } from "../src/llm.ts";
import { Budget } from "../src/web.ts";
import { FakeWeb, json, scriptedModel } from "./fakes.ts";

const profile = { about: "", roles: ["frontend engineer"], levels: ["mid-level"], notLevels: ["senior"], location: "Remote from India", pay: "show it" };
const noModel = () => scriptedModel(() => [json({ jobs: [], filterUrl: null, nextPages: [], lastPage: null, statedTotal: null })]).model;
const deps = (web: FakeWeb) => ({ web, model: noModel(), usage: new Usage("x"), profile, maxPages: 3, trace: () => {} });

describe("which links are company boards", () => {
  test("boards are recognised; a single job's link is not a board", () => {
    expect(atsBoard("https://job-boards.greenhouse.io/gitlab")).toMatchObject({ system: "greenhouse", name: "gitlab" });
    expect(atsBoard("https://boards.greenhouse.io/embed/job_board?for=acme")).toMatchObject({ system: "greenhouse", name: "acme" });
    expect(atsBoard("https://job-boards.greenhouse.io/gitlab/jobs/8940982002")).toBe(undefined);
    expect(atsBoard("https://jobs.lever.co/spotify?location=Remote")).toMatchObject({ system: "lever", name: "spotify" });
    expect(atsBoard("https://jobs.lever.co/spotify/2a55d6c9")).toBe(undefined);
    expect(atsBoard("https://jobs.ashbyhq.com/openai")).toMatchObject({ system: "ashby", name: "openai" });
    expect(atsBoard("https://nvidia.wd5.myworkdayjobs.com/en-US/NVIDIAExternalCareerSite")).toMatchObject({ system: "workday", name: "nvidia", site: "NVIDIAExternalCareerSite", locale: "en-US" });
    expect(atsBoard("https://nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite/job/India-Remote/Engineer_JR1")).toBe(undefined);
    expect(atsBoard("https://weworkremotely.com/remote-jobs")).toBe(undefined);
  });
});

describe("reading the list from the API", () => {
  test("Greenhouse: every job with its place, the company's name, and no credits", async () => {
    const web = new FakeWeb({}, {}, new Budget(0), {}, {
      "https://boards-api.greenhouse.io/v1/boards/gitlab/jobs": JSON.stringify({
        jobs: [
          { title: "Frontend Engineer", company_name: "GitLab", location: { name: "Remote, India" }, absolute_url: "https://job-boards.greenhouse.io/gitlab/jobs/1", first_published: "2026-11-20" },
          { title: "Backend Engineer", company_name: "GitLab", location: { name: "Remote, EMEA" }, absolute_url: "https://job-boards.greenhouse.io/gitlab/jobs/2" },
        ],
        meta: { total: 2 },
      }),
    });
    const r = await readBoard("https://job-boards.greenhouse.io/gitlab", deps(web));
    expect(web.calls).toEqual([]); // nothing paid
    expect(r.jobs).toHaveLength(2);
    expect(r.jobs[0]).toMatchObject({ title: "Frontend Engineer", company: "GitLab", location: "Remote, India", from: "api", listingUrl: "https://job-boards.greenhouse.io/gitlab" });
    expect(r.jobs[0]!.listing).toContain("Location: Remote, India");
    expect(r.strategy[0]).toContain("Greenhouse's public API: 2 jobs");
    expect(r.shortfall).toBe(undefined);
  });

  test("Lever: the link's own filters go to the API; places and remote/hybrid are kept", async () => {
    const asked: string[] = [];
    const web = new FakeWeb({}, {}, new Budget(0), {}, {});
    (web as any).raws = new Proxy({}, { get: (_t, url: string) => (asked.push(url), JSON.stringify([{ text: "Frontend Engineer", hostedUrl: "https://jobs.lever.co/acme/a1", categories: { location: "Bengaluru", allLocations: ["Bengaluru", "Remote India"] }, workplaceType: "remote" }])) });
    const r = await readAts("https://jobs.lever.co/acme?location=Remote%20India", web);
    const api = asked.find((u) => u.includes("api.lever.co"))!;
    expect(api).toContain("location=Remote+India");
    expect(api).toContain("mode=json");
    expect(r?.jobs[0]).toMatchObject({ company: "Acme", location: "Bengaluru / Remote India · Remote" });
  });

  test("Ashby: unlisted jobs are left out; pay is shown when the company shows it", async () => {
    const web = new FakeWeb({}, {}, new Budget(0), {}, {
      "https://api.ashbyhq.com/posting-api/job-board/acme?includeCompensation=true": JSON.stringify({
        jobs: [
          { title: "Product Engineer", location: "Remote", secondaryLocations: [{ location: "India" }], workplaceType: "Remote", jobUrl: "https://jobs.ashbyhq.com/acme/1", isListed: true, compensation: { compensationTierSummary: "$100K – $150K" } },
          { title: "Hidden", location: "SF", jobUrl: "https://jobs.ashbyhq.com/acme/2", isListed: false },
        ],
      }),
    });
    const r = await readAts("https://jobs.ashbyhq.com/acme", web);
    expect(r?.jobs.map((j) => j.title)).toEqual(["Product Engineer"]);
    expect(r?.jobs[0]).toMatchObject({ location: "Remote / India · Remote", pay: "$100K – $150K" });
  });

  test("Workday: pages through the list (20 a call), sends the link's filters, and says when it stops early", async () => {
    const bodies: any[] = [];
    const web = new FakeWeb({}, {}, new Budget(0), {}, {
      "https://acme.wd1.myworkdayjobs.com/wday/cxs/acme/Careers/jobs": (b) => {
        const req = JSON.parse(b!);
        bodies.push(req);
        const n = Math.min(20, 45 - req.offset);
        return JSON.stringify({ total: 45, jobPostings: Array.from({ length: n }, (_, i) => ({ title: `Engineer ${req.offset + i}`, externalPath: `/job/India-Remote/Engineer_${req.offset + i}`, locationsText: "India, Remote" })) });
      },
    });
    const r = await readAts("https://acme.wd1.myworkdayjobs.com/en-US/Careers?locationCountry=c4f78be1&q=frontend", web);
    expect(r?.jobs).toHaveLength(45);
    expect(bodies.map((b) => b.offset)).toEqual([0, 20, 40]);
    expect(bodies[0]).toMatchObject({ appliedFacets: { locationCountry: ["c4f78be1"] }, searchText: "frontend" });
    expect(r?.jobs[0]!.url).toBe("https://acme.wd1.myworkdayjobs.com/en-US/Careers/job/India-Remote/Engineer_0");
    expect(r?.note).toBe(undefined);
  });

  test("an API that fails or changed shape falls back to reading the page", async () => {
    const B = "https://job-boards.greenhouse.io/acme";
    const web = new FakeWeb({ [B]: "# Acme jobs\n- [Frontend Engineer](https://job-boards.greenhouse.io/acme/jobs/1)" }, {}, new Budget(5), {}, {
      "https://boards-api.greenhouse.io/v1/boards/acme/jobs": "<html>moved</html>",
    });
    const { model } = scriptedModel(() => [json({ jobs: [{ title: "Frontend Engineer", company: "Acme", location: null, pay: null, posted: null, url: "https://job-boards.greenhouse.io/acme/jobs/1" }], filterUrl: null, nextPages: [], lastPage: null, statedTotal: null })]);
    const r = await readBoard(B, { ...deps(web), model });
    expect(web.calls).toEqual([`scrape ${B}`]);
    expect(r.jobs.map((j) => j.from)).toEqual(["page"]);
  });
});
