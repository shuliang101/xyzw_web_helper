import cron from "node-cron";
import {
  CAMP_CLOSE_HOUR,
  CAMP_MATCH_DAYS,
  CAMP_OPEN_HOUR,
  CAMP_OPENING_TEXT,
  SHANGHAI_TIME_ZONE,
  isCampOpen,
} from "../shared/campSchedule.js";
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
    const schedule = `* ${CAMP_OPEN_HOUR}-${CAMP_CLOSE_HOUR - 1} * * ${CAMP_MATCH_DAYS.join(",")}`;
    this.job = cron.schedule(schedule, () => this.runDue(), {
      timezone: SHANGHAI_TIME_ZONE,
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
    if (!isCampOpen(new Date())) {
      throw Object.assign(new Error(`营地开放时间为${CAMP_OPENING_TEXT}，22:00 关闭`), { status: 400 });
    }
    this.running = true;
    try {
      return await runClubCamp({ roleIds, runType: "camp_manual" });
    } finally {
      this.running = false;
    }
  }
}
export const clubCampScheduler = new ClubCampScheduler();
