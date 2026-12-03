import express from "express";
import { assistStream, listModels } from "../controllers/aiController.js";

const router = express.Router();

router.get("/models", listModels);
router.post("/assist", assistStream);

export default router;
