// Annotation types for the PDF editor

export interface TextAnnotation {
  id: string;
  type: 'text';
  page: number;
  x: number;       // % of page width
  y: number;       // % of page height
  text: string;
  fontSize: number;
  color: string;   // hex e.g. "#000000"
}

export interface HighlightAnnotation {
  id: string;
  type: 'highlight';
  page: number;
  x: number;       // % of page width
  y: number;       // % of page height
  width: number;   // % of page width
  height: number;  // % of page height
  color: string;
}

export type Annotation = TextAnnotation | HighlightAnnotation;

export type Tool = 'select' | 'text' | 'highlight';
