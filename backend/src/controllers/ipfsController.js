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
 * to Pinata IPFS, then pin ERC-721-compatible metadata JSON and return its CID & URI.
 *
 * On partial failure, attempts best-effort cleanup of already-pinned file CIDs
 * and delegates error formatting to the centralized Express error handler.
 */
export async function uploadAssetBundle(req, res, next) {
  const pinnedFileCids = [];

  try {
    const { name, description } = validateAssetTextFields(req.body);
    const { image, certificate, inspectionReport } = validateUploadedFiles(
      req.files
    );

    const imageCID = await pinFileToIPFS(image.buffer, image.fileName, {
      mimeType: image.mimeType,
    });
    pinnedFileCids.push(imageCID);

    let certificateCID = null;
    if (certificate) {
      certificateCID = await pinFileToIPFS(
        certificate.buffer,
        certificate.fileName,
        { mimeType: certificate.mimeType }
      );
      pinnedFileCids.push(certificateCID);
    }

    let inspectionReportCID = null;
    if (inspectionReport) {
      inspectionReportCID = await pinFileToIPFS(
        inspectionReport.buffer,
        inspectionReport.fileName,
        { mimeType: inspectionReport.mimeType }
      );
      pinnedFileCids.push(inspectionReportCID);
    }

    const metadata = {
      name,
      description,
      image: `ipfs://${imageCID}`,
      certificate: certificateCID ? `ipfs://${certificateCID}` : null,
      inspectionReport: inspectionReportCID
        ? `ipfs://${inspectionReportCID}`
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
