import {
  getClubCampConfig,
  updateClubCampConfig,
  getClubCampMembers,
  updateClubCampMember,
  setClubCampMembersEnabled,
  getClubCampLogs,
  uploadClubCampMasterBin,
  syncClubCampMembers,
  getClubCampClubInfo,
} from "../services/clubCampService.js";
import { clubCampScheduler } from "../services/clubCampScheduler.js";
export const getClubCampConfigHandler = (req, res) =>
  res.json({ success: true, data: getClubCampConfig() });
export const updateClubCampConfigHandler = (req, res) => {
  const data = updateClubCampConfig(req.body || {});
  clubCampScheduler.reload();
  res.json({ success: true, data });
};
export const listClubCampMembersHandler = (req, res) =>
  res.json({ success: true, data: getClubCampMembers() });
export const getClubCampClubInfoHandler = (req, res) =>
  res.json({ success: true, data: getClubCampClubInfo() });
export const setClubCampMembersEnabledHandler = (req, res, next) => {
  try {
    res.json({ success: true, data: setClubCampMembersEnabled(req.body?.campEnabled) });
  } catch (error) {
    next(error);
  }
};
export const uploadClubCampMasterBinHandler = async (req, res, next) => {
  try {
    res.json({ success: true, data: await uploadClubCampMasterBin(req.file) });
  } catch (e) {
    next(e);
  }
};
export const syncClubCampMembersHandler = async (req, res, next) => {
  try {
    res.json({ success: true, data: await syncClubCampMembers() });
  } catch (e) {
    next(e);
  }
};
export const updateClubCampMemberHandler = (req, res, next) => {
  try {
    res.json({
      success: true,
      data: updateClubCampMember(req.params.id, req.body || {}),
    });
  } catch (e) {
    next(e);
  }
};
export const runClubCampHandler = async (req, res, next) => {
  try {
    const roleIds = Array.isArray(req.body?.roleIds)
      ? req.body.roleIds
      : undefined;
    res.json({ success: true, data: await clubCampScheduler.runNow(roleIds) });
  } catch (e) {
    next(e);
  }
};
export const listClubCampLogsHandler = (req, res) =>
  res.json({ success: true, data: getClubCampLogs(req.query.limit) });
