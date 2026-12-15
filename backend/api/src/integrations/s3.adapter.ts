import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { env } from "../config/env.js";

const s3Client = new S3Client({
  region: env.S3_REGION,
  ...(env.S3_ENDPOINT
    ? {
        endpoint: env.S3_ENDPOINT,
        forcePathStyle: true,
      }
    : {}),
});

export const s3Adapter = {
  async createPresignedPutUrl(params: {
    storageKey: string;
    mimeType: string;
    expiresInSeconds?: number;
  }): Promise<string> {
    const expiresIn = params.expiresInSeconds ?? 300;
    if (env.NODE_ENV === "test" && !process.env.AWS_ACCESS_KEY_ID && !process.env.AWS_WEB_IDENTITY_TOKEN_FILE) {
      return `https://${env.S3_BUCKET}.s3.${env.S3_REGION}.amazonaws.com/${params.storageKey}?X-Amz-Expires=${expiresIn}`;
    }

    const command = new PutObjectCommand({
      Bucket: env.S3_BUCKET,
      Key: params.storageKey,
      ContentType: params.mimeType,
    });
    return getSignedUrl(s3Client, command, { expiresIn });
  },

  async verifyObjectExists(storageKey: string): Promise<boolean> {
    if (env.NODE_ENV === "test" && !process.env.AWS_ACCESS_KEY_ID && !process.env.AWS_WEB_IDENTITY_TOKEN_FILE) {
      return true;
    }
    try {
      await s3Client.send(
        new HeadObjectCommand({
          Bucket: env.S3_BUCKET,
          Key: storageKey,
        }),
      );
      return true;
    } catch {
      return false;
    }
  },

  async downloadObjectBuffer(storageKey: string): Promise<Buffer> {
    const response = await s3Client.send(
      new GetObjectCommand({
        Bucket: env.S3_BUCKET,
        Key: storageKey,
      }),
    );
    if (!response.Body) {
      throw new Error(`Empty S3 body for key: ${storageKey}`);
    }
    const bytes = await response.Body.transformToByteArray();
    return Buffer.from(bytes);
  },
};
