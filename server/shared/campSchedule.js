export const SHANGHAI_TIME_ZONE = "Asia/Shanghai";
export const CAMP_MATCH_DAYS = [2, 3, 4];
export const CAMP_OPEN_HOUR = 10;
export const CAMP_CLOSE_HOUR = 22;
export const CAMP_OPENING_TEXT = "北京时间周二至周四每天 10:00 至 22:00";

const shanghaiClock = new Intl.DateTimeFormat("en-CA", {
  timeZone: SHANGHAI_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export const getShanghaiParts = (date) => Object.fromEntries(
  shanghaiClock.formatToParts(date)
    .filter(({ type }) => type !== "literal")
    .map(({ type, value }) => [type, value]),
);

export const shanghaiDateKey = (date) => {
  const { year, month, day } = getShanghaiParts(date);
  return `${year}-${month}-${day}`;
};

export const getShanghaiWeekday = (date) =>
  new Date(`${shanghaiDateKey(date)}T00:00:00Z`).getUTCDay();

export const isCampOpenHour = (hour) =>
  hour >= CAMP_OPEN_HOUR && hour < CAMP_CLOSE_HOUR;

export const isCampOpen = (date) =>
  CAMP_MATCH_DAYS.includes(getShanghaiWeekday(date)) &&
  isCampOpenHour(Number(getShanghaiParts(date).hour));
