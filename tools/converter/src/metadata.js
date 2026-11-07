import JSZip from 'jszip';

export const AUTHOR = 'Walnut Exporter';
export const XMP_TOOLKIT = '3.1-701';

export async function addExportMetadata(presentation) {
  const zip = await JSZip.loadAsync(presentation);
  // PPTX has no standard XMP field: preserve a real packet as a custom XML part.
  zip.file('customXml/item1.xml', `<?xml version="1.0" encoding="UTF-8"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="${XMP_TOOLKIT}">
  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
    <rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/">
      <dc:creator><rdf:Seq><rdf:li>${AUTHOR}</rdf:li></rdf:Seq></dc:creator>
      <xmp:CreatorTool>${AUTHOR}</xmp:CreatorTool>
    </rdf:Description>
  </rdf:RDF>
</x:xmpmeta>`);
  zip.file('docProps/custom.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">
  <property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="2" name="XMP Toolkit"><vt:lpwstr>${XMP_TOOLKIT}</vt:lpwstr></property>
</Properties>`);
  const contentTypes = await zip.file('[Content_Types].xml').async('string');
  zip.file('[Content_Types].xml', contentTypes.replace('</Types>', '<Override PartName="/docProps/custom.xml" ContentType="application/vnd.openxmlformats-officedocument.custom-properties+xml"/><Override PartName="/customXml/item1.xml" ContentType="application/xml"/></Types>'));
  const relations = await zip.file('_rels/.rels').async('string');
  zip.file('_rels/.rels', relations.replace('</Relationships>', '<Relationship Id="rIdWalnutProperties" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties" Target="docProps/custom.xml"/></Relationships>'));
  const presentationRelations = await zip.file('ppt/_rels/presentation.xml.rels').async('string');
  zip.file('ppt/_rels/presentation.xml.rels', presentationRelations.replace('</Relationships>', '<Relationship Id="rIdWalnutXmp" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/customXml" Target="../customXml/item1.xml"/></Relationships>'));
  const core = await zip.file('docProps/core.xml').async('string');
  zip.file('docProps/core.xml', core.replace(/<cp:lastModifiedBy>.*?<\/cp:lastModifiedBy>/s, `<cp:lastModifiedBy>${AUTHOR}</cp:lastModifiedBy>`));
  const app = await zip.file('docProps/app.xml').async('string');
  zip.file('docProps/app.xml', app.replace(/<Application>.*?<\/Application>/s, `<Application>${AUTHOR}</Application>`));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 3 } });
}
