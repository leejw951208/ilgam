import { Injectable, type PipeTransform } from '@nestjs/common';
import { z } from 'zod';
import { invalid, notFound } from './errors.js';

z.config(z.locales.ko());

export class ZodPipe<S extends z.ZodType> implements PipeTransform<unknown, z.output<S>> {
  constructor(private readonly schema: S) {}

  transform(value: unknown): z.output<S> {
    const result = this.schema.safeParse(value ?? {});
    if (result.success) return result.data;
    const fields: Record<string, string> = {};
    for (const issue of result.error.issues) fields[String(issue.path[0] ?? 'body')] ??= issue.message;
    throw invalid(fields);
  }
}

@Injectable()
export class IdPipe implements PipeTransform<string, string> {
  transform(value: string): string {
    if (!z.uuid().safeParse(value).success) throw notFound();
    return value;
  }
}
