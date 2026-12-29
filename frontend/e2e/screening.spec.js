const {test,expect} = require('@playwright/test');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {readFile} = require('node:fs/promises');

test('document screening, full-session search, export and deep link',async({page,request})=>{
  const email=randomUUID()+'@example.test',password=randomUUID();
  const api=process.env.TEST_API_URL || 'http://localhost:4100';
  const account=await request.post(api+'/api/auth/register',{data:{name:'Synthetic reviewer',email,password}});
  expect(account.status()).toBe(201);
  const {token}=await account.json();
  await page.goto('/login');
  await page.locator('input[type=email]').fill(email);
  await page.locator('input[type=password]').fill(password);
  await page.locator('button[type=submit]').click();
  await expect(page).toHaveURL(/dashboard/);
  await page.goto('/upload');
  const fixtures=path.resolve(__dirname,'../../backend/test/fixtures');
  await page.locator('input[type=file][multiple]').setInputFiles(['profile.docx','profile.pdf'].map(f=>path.join(fixtures,f)));
  await page.locator('textarea').fill('Required: React and TypeScript');
  const batchUrl = '**/api/resumes/batches/*';
  await page.route(batchUrl, route => route.request().method() === 'GET' ? route.abort() : route.continue());
  const submitted = page.waitForResponse(response => response.url().includes('/resumes/batches/') &&
    response.request().method() === 'POST');
  await page.getByRole('button',{name:'Start Screening'}).click();
  expect((await submitted).status()).toBe(202);
  const batchEndpoint = (await submitted).url();
  const context = page.context();
  await page.close();
  await expect.poll(async () => {
    const headers = { Authorization: 'Bearer ' + token };
    const batch = await (await request.get(batchEndpoint, { headers })).json();
    if (!batch.finished) return false;
    const session = await (await request.get(api + '/api/screening/' + batch.sessionId, { headers })).json();
    return session.status === 'completed' && Boolean(session.topCandidate);
  }, { timeout: 20000 }).toBe(true);
  page = await context.newPage();
  await page.goto('/login');
  await page.locator('input[type=email]').fill(email);
  await page.locator('input[type=password]').fill(password);
  await page.locator('button[type=submit]').click();
  await expect(page).toHaveURL(/dashboard/);
  await page.goto('/upload');
  await page.getByRole('button', { name: 'Check Results' }).click();
  await expect(page.getByText('2 resumes processed successfully')).toBeVisible({ timeout: 15000 });
  await page.getByText('View Results',{exact:true}).click();
  await expect(page).toHaveURL(/results\/[a-f0-9]{24}/);
  await expect(page.getByText('Ada Example',{exact:true})).toBeVisible();
  const sessionId=page.url().split('/').pop();
  // Cross both the historical 20-row truncation and the current transport page size.
  for(let i=0;i<101;i++) {
    const res=await request.post(api+'/api/candidates',{headers:{Authorization:'Bearer '+token},
      data:{name:'Synthetic applicant '+String(i).padStart(3,'0'),sessionId,skills:['Python','SQL']}});
    expect(res.status()).toBe(201);
  }
  await page.reload();
  const search=page.getByPlaceholder('Search name, email, skill...');
  await page.getByRole('button',{name:'Next ›'}).click();
  await expect(page.getByText(/page 2 of 11/)).toBeVisible();
  await search.fill('applicant 100');
  await expect(page.getByText('Synthetic applicant 100',{exact:true})).toBeVisible();
  for(const format of ['CSV','Excel']){
    const download=page.waitForEvent('download');
    await page.getByRole('button',{name:format,exact:true}).click();
    const bytes=await readFile(await (await download).path());
    if(format==='CSV'){
      expect(bytes.toString()).toContain('Synthetic applicant 100');
      expect(bytes.toString()).toContain('Python; SQL');
      expect(bytes.toString()).not.toContain('Synthetic applicant 099');
    } else {
      const {execFileSync}=require('node:child_process');
      const verifyWorkbook = [
        'import io, sys, zipfile, xml.etree.ElementTree as ET',
        'z = zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read()))',
        "strings = [n.text for n in ET.fromstring(z.read('xl/sharedStrings.xml')).iterfind('.//{*}t')]",
        "sheet = ET.fromstring(z.read('xl/worksheets/sheet1.xml'))",
        "assert strings[int(sheet.find(\".//{*}c[@r='G2']/{*}v\").text)] == 'Python; SQL'",
        "assert len(sheet.findall('.//{*}row')) == 2"
      ].join('\n');
      execFileSync('python3',['-c',verifyWorkbook],{input:bytes});
    }
  }
  await page.getByRole('button',{name:'View',exact:true}).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog',{name:'Candidate details'})).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  page.once('dialog', dialog => dialog.accept());
  await page.getByTitle('Delete pipeline').click({force:true});
  await expect(page).toHaveURL(/dashboard/);
  await expect(page.getByText('Synthetic applicant 100',{exact:true})).toHaveCount(0);
});
