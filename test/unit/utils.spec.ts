import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { toDiskPath, verifyUploads } from '../../project/src/common/files/upload.util';
import { money } from '../../project/src/common/money';
import { buildMeta } from '../../project/src/common/types';
import { giftCode, linkCode } from '../../project/src/common/utils/crypto.util';
import { addMonths } from '../../project/src/common/utils/query.util';
import { cleanText, renderScript } from '../../project/src/common/utils/template.util';

describe('story script engine', () => {
  it('fills the names and picks the Arabic form by gender', () => {
    const body = '{{child_name}} {{g:بطل|بطلة}}';
    expect(renderScript(body, { child_name: 'ليلى', gender: 'girl' })).toBe('ليلى بطلة');
    expect(renderScript(body, { child_name: 'سامي', gender: 'boy' })).toBe('سامي بطل');
  });

  it('never lets a value inject HTML or another placeholder', () => {
    expect(cleanText('<b>x</b> {{city}}')).toBe('x city');
  });

  it('leaves unknown placeholders untouched', () => {
    expect(renderScript('{{password}}', {})).toBe('{{password}}');
  });
});

describe('codes and money', () => {
  it('builds readable gift and link codes', () => {
    expect(giftCode()).toMatch(/^HB-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(linkCode()).toMatch(/^[a-z2-9]{8}$/);
  });

  it('keeps decimals exact and serializes them as strings', () => {
    const total = money(0.1).plus(money(0.2));
    expect(JSON.stringify({ total })).toBe('{"total":"0.3"}');
  });

  it('computes pagination meta', () => {
    expect(buildMeta(87, 2, 10).totalPages).toBe(9);
    expect(buildMeta(0, 1, 10).totalPages).toBe(1);
  });
});

describe('billing months', () => {
  it('keeps the day, or takes the last day of a shorter month', () => {
    const jan31 = new Date(Date.UTC(2027, 0, 31));
    expect(addMonths(jan31, 1).toISOString().slice(0, 10)).toBe('2027-02-28');
    expect(addMonths(jan31, 2).toISOString().slice(0, 10)).toBe('2027-03-31');
  });
});

describe('upload safety', () => {
  it('refuses paths that leave the uploads folder', () => {
    expect(toDiskPath('/uploads/../.env')).toBeNull();
    expect(toDiskPath('/uploads/audio/a.mp3')).not.toBeNull();
  });

  it('rejects and deletes a file whose content does not match its extension', async () => {
    const path = join(tmpdir(), `fake-${process.pid}.png`);
    await fs.writeFile(path, 'not really a png');
    await expect(verifyUploads([{ path, originalname: 'a.png' } as Express.Multer.File])).rejects.toThrow('does not match');
    await expect(fs.access(path)).rejects.toThrow();
  });
});
