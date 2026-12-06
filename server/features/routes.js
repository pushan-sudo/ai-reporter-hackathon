// 第二、三层功能的路由汇总。归属：主力（各功能的同学不用改这个文件，只改自己的功能文件）。

import { Router } from "express";
import rehearsal from "./rehearsal.js";
import replyCoach from "./replyCoach.js";
import material from "./material.js";

const router = Router();
router.use(rehearsal);   // 写代码的同学甲
router.use(replyCoach);  // 写代码的同学甲
router.use(material);    // 写代码的同学乙

export default router;
