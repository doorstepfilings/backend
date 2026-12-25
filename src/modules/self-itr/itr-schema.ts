import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ItrForm } from './itr-domain';
import type { Issue } from './itr-domain';
import Ajv from 'ajv-draft-04';
import type { ValidateFunction } from 'ajv';

export interface SchemaNode {
  type?: string;
  title?: string;
  description?: string;
  $ref?: string;
  properties?: Record<string, SchemaNode>;
  definitions?: Record<string, SchemaNode>;
  items?: SchemaNode;
  required?: string[];
  enum?: Array<string | number>;
  pattern?: string;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
  allOf?: SchemaNode[];
  anyOf?: SchemaNode[];
  oneOf?: SchemaNode[];
  additionalProperties?: boolean;
}
export interface OfficialField {
  path: string;
  schedule: string;
  label: string;
  type: string;
  required: boolean;
  enum?: Array<string | number>;
  pattern?: string;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  source: string;
  mode: 'entered' | 'calculated' | 'system';
}
export const SCHEMA_FILES: Record<
  ItrForm,
  { file: string; sha256: string; url: string }
> = {
  ITR1: {
    file: 'ITR-1_2026_Main_V1.1.json',
    sha256: 'ee0729b982386837074e60523feb73d8d668ccb85a90bc3916e8e16a8235e732',
    url: 'https://www.incometax.gov.in/iec/foportal/sites/default/files/2026-06/ITR-1_2026_Main_V1.1.json',
  },
  ITR2: {
    file: 'ITR-2_2026_Main_V1.2.json',
    sha256: 'b35f9052616a1b00d8d9810ebe08b4efbbb2d02e45bb78f77146cbcf0ce9a1cf',
    url: 'https://www.incometax.gov.in/iec/foportal/sites/default/files/2026-08/ITR-2_2026_Main_V1.2.json',
  },
  ITR3: {
    file: 'ITR-3_2026_Main_V1.1.json',
    sha256: 'a1bd1a4020db0faff2ad1af738fd2ea599790e7c3b265fc4f5d979e280f0b8ae',
    url: 'https://www.incometax.gov.in/iec/foportal/sites/default/files/2026-07/ITR-3_2026_Main_V1.1.json',
  },
  ITR4: {
    file: 'ITR-4_2026_Main_V1.1.json',
    sha256: 'e4f640764e3c523bdf391c1f5a07adebcf02e033ec8b209240b6f75fb612cf87',
    url: 'https://www.incometax.gov.in/iec/foportal/sites/default/files/2026-07/ITR-4_2026_Main_V1.1.json',
  },
};
const cache = new Map<
  ItrForm,
  { schema: SchemaNode; tree: SchemaNode; fields: OfficialField[] }
>();
const partialValidators = new Map<ItrForm, ValidateFunction>();
export function validateOfficial(
  values: Record<string, unknown>,
  form: ItrForm,
): Issue[] {
  if (!Object.keys(values).length) return [];
  let validate = partialValidators.get(form);
  if (!validate) {
    const source = officialSchema(form).schema;
    const partial = JSON.parse(
      JSON.stringify({
        ...source.definitions?.[form],
        definitions: source.definitions,
      }),
    ) as SchemaNode;
    const relax = (node: SchemaNode) => {
      delete node.required;
      for (const child of Object.values(node.properties || {})) relax(child);
      for (const child of Object.values(node.definitions || {})) relax(child);
      if (node.items) relax(node.items);
      for (const child of [
        ...(node.allOf || []),
        ...(node.anyOf || []),
        ...(node.oneOf || []),
      ])
        relax(child);
    };
    relax(partial);
    const ajv = new Ajv({
      allErrors: true,
      strict: false,
      validateFormats: false,
    });
    validate = ajv.compile(partial);
    partialValidators.set(form, validate);
  }
  if (validate(values)) return [];
  return (validate.errors || []).slice(0, 100).map((error) => ({
    fieldPath: `official${error.instancePath.replaceAll('/', '.')}`,
    severity: 'error',
    message: `Official schedule field ${error.instancePath || 'root'} ${error.message || 'is invalid'}.`,
  }));
}
export function labelFor(key: string): string {
  return key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]/g, ' ');
}
export function officialSchema(form: ItrForm) {
  const hit = cache.get(form);
  if (hit) return hit;
  const source = SCHEMA_FILES[form];
  const schemaPath =
    [
      join(__dirname, 'schemas', source.file),
      join(
        __dirname,
        '..',
        '..',
        'src',
        'modules',
        'self-itr',
        'schemas',
        source.file,
      ),
      join(
        __dirname,
        '..',
        '..',
        '..',
        'src',
        'modules',
        'self-itr',
        'schemas',
        source.file,
      ),
      join(process.cwd(), 'src', 'modules', 'self-itr', 'schemas', source.file),
    ].find((candidate) => existsSync(candidate)) ??
    join(__dirname, 'schemas', source.file);
  const normalizedText = readFileSync(schemaPath, 'utf8').replace(
    /\r\n/g,
    '\n',
  );
  if (
    createHash('sha256').update(normalizedText).digest('hex') !== source.sha256
  )
    throw new Error('Official schema integrity check failed.');
  const schema = JSON.parse(normalizedText) as SchemaNode;
  const resolve = (node: SchemaNode, depth = 0): SchemaNode => {
    if (depth > 35) throw new Error('Schema reference depth exceeded.');
    if (node.$ref) {
      const target = schema.definitions?.[node.$ref.split('/').pop()!];
      if (!target) throw new Error('Unresolved official schema reference.');
      const rest = { ...node };
      delete rest.$ref;
      return resolve({ ...target, ...rest }, depth + 1);
    }
    let result = { ...node };
    if (result.allOf) {
      for (const part of result.allOf)
        result = { ...result, ...resolve(part, depth + 1) };
      delete result.allOf;
    }
    if (result.properties)
      result.properties = Object.fromEntries(
        Object.entries(result.properties).map(([key, value]) => [
          key,
          resolve(value, depth + 1),
        ]),
      );
    if (result.items) result.items = resolve(result.items, depth + 1);
    return result;
  };
  const root = schema.definitions?.[form];
  if (!root) throw new Error('Missing form root.');
  const tree = resolve(root);
  const fields: OfficialField[] = [];
  const walk = (node: SchemaNode, path: string, required: boolean) => {
    if (node.properties) {
      for (const [key, child] of Object.entries(node.properties))
        walk(
          child,
          path ? `${path}.${key}` : key,
          Boolean(node.required?.includes(key)),
        );
      return;
    }
    if (node.items) {
      walk(node.items, `${path}[]`, required);
      return;
    }
    const schedule = path.split('.')[0];
    fields.push({
      path,
      schedule,
      label: labelFor(path.split('.').pop()!),
      type: node.type || 'string',
      required,
      enum: node.enum,
      pattern: node.pattern,
      minimum: node.minimum,
      maximum: node.maximum,
      minLength: node.minLength,
      maxLength: node.maxLength,
      source: source.url,
      mode: /CreationInfo|Form_ITR/.test(schedule)
        ? 'system'
        : /TaxComputation|PartB|TaxPaid/.test(schedule)
          ? 'calculated'
          : 'entered',
    });
  };
  walk(tree, '', false);
  const result = { schema, tree, fields };
  cache.set(form, result);
  return result;
}
