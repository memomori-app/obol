export class TemplateError extends Error {
  override name = 'TemplateError'
}

export interface ParseErrorDetails {
  templateName: string
  line: number
  undefinedFunction?: string
}

export class ParseError extends TemplateError {
  override name = 'ParseError'
  templateName: string
  line: number
  undefinedFunction: string | undefined

  constructor(message: string, details: ParseErrorDetails) {
    super(message)
    this.templateName = details.templateName
    this.line = details.line
    this.undefinedFunction = details.undefinedFunction
  }
}

export function parseError(
  message: string,
  details: ParseErrorDetails,
): ParseError {
  return new ParseError(
    `template: ${details.templateName}:${details.line}: ${message}`,
    details,
  )
}

export interface ExecErrorDetails {
  templateName: string
  line?: number
  column?: number
  context?: string
  cause?: unknown
}

export class ExecError extends TemplateError {
  override name = 'ExecError'
  templateName: string
  line: number | undefined
  column: number | undefined
  context: string | undefined

  constructor(message: string, details: ExecErrorDetails) {
    super(
      message,
      details.cause === undefined ? undefined : { cause: details.cause },
    )
    this.templateName = details.templateName
    this.line = details.line
    this.column = details.column
    this.context = details.context
  }
}
