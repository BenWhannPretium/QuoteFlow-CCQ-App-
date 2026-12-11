import { test as setup } from '@playwright/test';

import { LEGAL_REVIEW_STAGE, writeSetting } from './settings';

// FB-52 (N1210-02): `legal_review_stage` is seeded COMMIT_HANDOFF (the Legal review moves to Commit & Hand
// Off). The specs written before FB-52 check the Legal review at Final Review, which is exactly the
// behaviour of FINAL_REVIEW, so the shell and mobile projects run with it pinned there. The fb52-55 project
// runs after every other project with the seed value (COMMIT_HANDOFF) and checks the move.
setup(
  'pin legal_review_stage to FINAL_REVIEW for the specs written before FB-52',
  async ({ request }) => {
    await writeSetting(request, LEGAL_REVIEW_STAGE, 'FINAL_REVIEW', 'FB-52 e2e: pre-FB-52 specs');
  },
);
