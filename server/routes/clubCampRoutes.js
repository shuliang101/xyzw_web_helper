import { Router } from "express";
import multer from "multer";
import { config } from "../config/index.js";
import { ensureDir } from "../utils/fileSystem.js";
import { authenticate, requireAdmin } from "../middleware/auth.js";
import {
  getClubCampConfigHandler,
  updateClubCampConfigHandler,
  listClubCampMembersHandler,
  updateClubCampMemberHandler,
  setClubCampMembersEnabledHandler,
  runClubCampHandler,
  listClubCampLogsHandler,
  getClubCampClubInfoHandler,
  uploadClubCampMasterBinHandler,
  syncClubCampMembersHandler,
} from "../controllers/clubCampController.js";
ensureDir(config.clubCampUploadDir);
const upload = multer({
  dest: config.clubCampUploadDir,
  limits: { fileSize: 50 * 1024 * 1024 },
});
const router = Router();
router.use(authenticate, requireAdmin);
router.get("/config", getClubCampConfigHandler);
router.get("/club-info", getClubCampClubInfoHandler);
router.put("/config", updateClubCampConfigHandler);
router.post(
  "/master-bin",
  upload.single("bin"),
  uploadClubCampMasterBinHandler,
);
router.post("/sync-members", syncClubCampMembersHandler);
router.get("/members", listClubCampMembersHandler);
router.put("/members/enabled", setClubCampMembersEnabledHandler);
router.put("/members/:id", updateClubCampMemberHandler);
router.post("/run", runClubCampHandler);
router.get("/logs", listClubCampLogsHandler);
export default router;
