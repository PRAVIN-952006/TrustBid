import {
  pinFileToIPFS,
  pinJSONToIPFS,
  unpinFromIPFS,
} from "../utils/pinata.js";
import {
  validateAssetTextFields,
  validateUploadedFiles,
} from "../utils/fileValidation.js";

/**
 * Upload validated asset image, optional certificate, and optional inspectionReport
 * concurrently to Pinata IPFS, then pin ERC-721-compatible metadata JSON and return
 * its CID & URI.
 *
 * On partial failure (either during parallel file pinning or metadata JSON pinning),
 * attempts best-effort unpin of every already-pinned file CID and delegates error
 * formatting to the centralized Express error handler.
 */
export async function uploadAssetBundle(req, res, next) {
  const pinnedFileCids = [];

  try {
    const { name, description } = validateAssetTextFields(req.body);
    const { image, certificate, inspectionReport } = validateUploadedFiles(
      req.files
    );

    const filesToPin = [{ key: "image", file: image }];
    if (certificate) {
      filesToPin.push({ key: "certificate", file: certificate });
    }
    if (inspectionReport) {
      filesToPin.push({ key: "inspectionReport", file: inspectionReport });
    }

    const pinResults = await Promise.allSettled(
      filesToPin.map(({ file }) =>
        pinFileToIPFS(file.buffer, file.fileName, { mimeType: file.mimeType })
      )
    );

    const cidsByKey = {};
    let firstError = null;

    pinResults.forEach((result, index) => {
      if (result.status === "fulfilled") {
        const cid = result.value;
        pinnedFileCids.push(cid);
        cidsByKey[filesToPin[index].key] = cid;
      } else if (!firstError) {
        firstError = result.reason;
      }
    });

    if (firstError) {
      throw firstError;
    }

    const metadata = {
      name,
      description,
      image: `ipfs://${cidsByKey.image}`,
      certificate: cidsByKey.certificate
        ? `ipfs://${cidsByKey.certificate}`
        : null,
      inspectionReport: cidsByKey.inspectionReport
        ? `ipfs://${cidsByKey.inspectionReport}`
        : null,
    };

    const metadataCID = await pinJSONToIPFS(metadata);

    return res.status(201).json({
      status: "success",
      metadataCID,
      metadataURI: `ipfs://${metadataCID}`,
    });
  } catch (error) {
    if (pinnedFileCids.length > 0) {
      await Promise.allSettled(
        pinnedFileCids.map((cid) => unpinFromIPFS(cid))
      );
    }
    return next(error);
  }
}
