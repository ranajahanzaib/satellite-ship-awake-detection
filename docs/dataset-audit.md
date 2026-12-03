# UEIKAP SAR dataset audit

## Release selected for inspection

The project acquisition utility selects the UEIKAP version 1.0 Sentinel-1 SAR
archive and its accompanying README from [Zenodo record 18391027](https://zenodo.org/records/18391027).
The record lists the archive as 1,571,288,093 bytes with MD5
`356148359a9ae6b7ae3d3cec2fb61304`. The 11,963,466,612-byte optical archive is
not selected. Release metadata and checksums are verified against the Zenodo
API when the download command runs.

## Inspection results

No verified archive-derived inventory is published with this repository. File
counts, annotation fields, raster properties, AIS schemas, file relationships,
and duplicate or corruption results therefore remain unreported. The audit
utility samples JSON annotation schemas and records candidate paths, but those
filename-based candidates are not evidence of a verified relationship. TIFF
metadata requires Rasterio or GDAL and is not reported by the current
standard-library audit.

To inspect a local copy, follow the acquisition commands in the root
[README](../README.md). The generated inventory is local data and is excluded
from Git.

## Provenance and licensing

- Dataset: [UEIKAP version 1.0](https://doi.org/10.5281/zenodo.18391027)
- Dataset license listed by Zenodo: [Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/)
- Downloaded files: `UEIKAP_SAR.zip` and `README_UEIKAP.md`
- Archive integrity: published MD5 is checked; the local manifest also records
  SHA-256 checksums after successful retrieval.

The software license in this repository does not replace the dataset's
attribution and licensing terms. Cite the dataset authors and source record
when using the data or derivatives.
