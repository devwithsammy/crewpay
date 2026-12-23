import multer from 'multer';
import { MAX_UPLOAD_BYTES } from '@crewpay/shared/constants';

/** Kept in memory: documents are stored in MongoDB, not on disk. */
export const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
  defParamCharset: 'utf8',
});
