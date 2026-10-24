import cron from "node-cron";
import { getDueClubCampMembers, runClubCamp } from "./clubCampService.js";
class ClubCampScheduler {
  constructor() {
    this.job = null;
    this.running = false;
  }
  start() {
    this.reload();
  }
  stop() {
    this.job?.stop();
    this.job = null;
  }
  reload() {
    this.stop();
    this.job = cron.schedule("* * * * *", () => this.runDue(), {
      timezone: "Asia/Shanghai",
    });
  }
  async runDue() {
    if (this.running) return { skipped: true };
    const due = getDueClubCampMembers(new Date());
    if (!due.length) return { totalMembers: 0 };
    this.running = true;
    try {
      return await runClubCamp({
        roleIds: due.map((item) => item.role_id),
        runType: "camp_auto",
      });
    } finally {
      this.running = false;
    }
  }
  async runNow(roleIds) {
    if (this.running) return { skipped: true };
    this.running = true;
    try {
      return await runClubCamp({ roleIds, runType: "camp_manual" });
    } finally {
      this.running = false;
    }
  }
}
export const clubCampScheduler = new ClubCampScheduler();
