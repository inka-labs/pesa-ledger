# Getting started with Pesa Ledger

Pesa Ledger is a household budget that runs on your own computer. You plan what each month's money is for, record
what you spend, and see where it went. Your figures stay on your computer: nothing is uploaded anywhere.

## 1. Install it

You'll get a zip file from whoever shares Pesa Ledger with you: `Pesa-Ledger-<version>-mac.zip` or
`Pesa-Ledger-<version>-windows.zip`.

### On a Mac

1. Double-click the zip to unzip it, and open the **Pesa Ledger** folder.
2. Double-click **Install Pesa Ledger**.
   The first time, macOS may say it "can't be opened" or "could not be verified". That's because the installer
   isn't registered with Apple. Right-click (or Control-click) it, choose **Open**, then **Open** again. Or go to
   **System Settings → Privacy & Security**, scroll down and click **Open Anyway**.
3. A window shows the progress. The first install downloads Python and a few packages (about 150 MB) and takes a
   few minutes. You don't need a password.
4. Pesa Ledger opens in your browser. From now on, open it from **Applications**, or press **⌘ Space** and type
   *Pesa*.

### On Windows

1. Right-click the zip, choose **Extract All…**, and open the **Pesa Ledger** folder.
2. Double-click **Install Pesa Ledger**.
   If Windows shows "Windows protected your PC", click **More info**, then **Run anyway**. No administrator rights
   are needed.
3. A window shows the progress. The first install takes a few minutes.
4. Pesa Ledger opens in your browser. From now on, open it from the **Start menu** or the **Desktop** shortcut.

### On Linux, or from the code

You need [pixi](https://pixi.sh). Then:

    git clone https://github.com/inka-labs/pesa-ledger.git
    cd pesa-ledger
    pixi run start

## 2. Your first ten minutes

When it first opens, choose how to start:

- **Start with standard categories** (rent, food, transport, savings…), then rename or remove any you don't use.
- **Build my own categories** from scratch.
- **Explore with example figures** first, to see what a few months look like. *Clear them* removes them when you're done.
- **Import a CSV**, if you already keep your figures in a spreadsheet.

Then work through the three pages in the menu:

1. **Budget.** Press **Plan the month** and it walks you through it: what's coming in, a rule to split it by
   (50/30/20 or another), and a suggested amount for every category, taken from your budget, your "every month"
   amounts or a usual month. Change any of them until the bar says *Every shilling has a job*, then **Use this plan**.
   You can also type amounts straight in. Tick **Only Nov** for an amount that's just for this month, such as school
   fees or an insurance bill.
2. **Add expense** (top of the menu, or the round **+** on a phone). The quickest way is the **Quick add** line at
   the top: type it the way you'd say it and press Enter.

   | You type | It adds |
   |---|---|
   | `naivas 2,350` | 2,350 to Food & groceries, today |
   | `lunch 450 yesterday` (or `jana`) | 450 to Food & groceries, yesterday |
   | `matatu 150 mon` | 150 to Transport, last Monday |
   | `rent 40k 1st` | 40,000 to Rent, on the 1st |
   | `USD 15 netflix` | 15 dollars at today's rate, to Subscriptions |

   It shows what it read before you press Enter, with other likely categories to pick from, and it learns from the
   expenses you add. Or fill in the amount, category and note below it. If you'd rather type the month's total
   straight in, do that on the **Spending** page.
3. **Home** shows how the month is going:
   - what's left to spend, and where you're heading by month end;
   - last month in review;
   - anything worth a look, such as a category over budget or one you usually record that's still empty.

**Settings** (bottom of the menu) has your categories, your currency and others to show amounts in, and backups. It
also has the look: light or dark, the colours, and whether the menu sits at the side or across the top.

### Good to know

- **Pay day near the end of the month?** In **Settings → General**, set your payday. Each month then holds that
  month's pay and the next month's spending.
- **One-off costs** (a car, a deposit, a bonus): give them a category of their own and tick **One-off** on it, in
  **Settings → Categories**. The usual-month comparisons and forecasts then leave them out.
- **Other currencies:** type `USD 20` or `$20` in any amount box and it's converted at today's rate.
- **Undo:** ⌘Z (Ctrl Z on Windows), or the Undo button at the top. The last 50 changes can be undone.
- **Search:** ⌘K (Ctrl K) finds any page, month, category or action.
- **Health** (under More) checks your money against common rules of thumb: how much you save, how long your
  emergency fund would last, debt repayments against income, net worth over the year, income against inflation.
  **Where to look first** at the top lists the changes that would free the most money each month.
- **Year in review** (under More, and on Home in December and January) puts the year beside the one before:
  totals, what changed most, the budget, net worth, goals and every health check. **Print or save as PDF** keeps a
  copy.

### Keeping it private

- **Hide amounts:** the eye at the top turns every amount into dots, for when you share your screen or someone is
  looking over your shoulder. Click it again to show them.
- **PIN lock:** if others use this computer, set a PIN in **Settings → General → PIN lock**. Pesa Ledger then asks for
  it when it opens and locks itself after a while unused (you choose how long). The lock button at the top locks it at
  once. Forgot the PIN? Quit Pesa Ledger, delete `lock.json` from the `.pesa-ledger` folder, and open it again; your
  figures stay as they are.

## 3. Your figures and backups

Everything is in a folder in your home folder, readable only by you:

| | |
|---|---|
| Mac | `~/.pesa-ledger` (your home folder, then the hidden `.pesa-ledger` folder) |
| Windows | `C:\Users\<you>\.pesa-ledger` |

Before the first change of each day, and before every update, the whole ledger is copied to `backups/` inside that
folder; the last 60 days are kept. **Settings → General** lists them, and can restore one or make a backup now.
**Restore…** first shows what it would change (each year's figures, categories and goals) before you confirm. To
move to a new computer, install Pesa Ledger there, then copy the `.pesa-ledger` folder across.

**Download** (in Settings) saves your figures for a spreadsheet:

- **Excel workbook:** one year, with a summary against the year before, month by month, every category, budget
  against actual, net worth, your expenses and the health checks. The totals are formulas. The Year page and Year in
  review have the same download.
- **Tidy CSVs:** every year, one row per figure (figures and budgets, month totals, expenses, balances), for a pivot
  table, Google Sheets or pandas.

**Export CSV** writes everything in the shape **Import CSV** reads, to bring it back in later.

## 4. Updating

From version 0.2.0, Pesa Ledger checks once a day for a new version. When there is one, a note at the top of the page
says it's ready (**What's new** shows what changed); press **Update now**. It downloads the new version, checks that
it really comes from the project (a signature and a checksum), backs up your ledger, installs it and opens it again,
in a minute or two. Your figures live in `.pesa-ledger`, apart from the app, and stay as they are. The **×** on the
note hides it until the next version.

**Settings → General → Updates** shows the version you have, checks now, and turns the daily check off. The check
asks GitHub for the latest release and sends nothing about you or your figures.

**Updating from 0.1.0:** 0.1.0 can't update itself, so do it by hand once. Download the zip for your computer from
the [latest release](https://github.com/inka-labs/pesa-ledger/releases/latest), unzip it and run its **Install Pesa
Ledger** the same way as the first time. It replaces the app and keeps your figures. If Pesa Ledger is open, the
installer closes it first and nothing is lost, because every change is saved as you make it. After that, updates come
through the app.

## 5. Uninstalling

- **Mac:** in Pesa Ledger, **Settings → General → Quit Pesa Ledger**. Then double-click **Uninstall Pesa Ledger** (in
  the unzipped folder, or in `~/Library/Application Support/Pesa Ledger`).
- **Windows:** **Settings → Apps → Installed apps → Pesa Ledger → Uninstall**.

Both ask before deleting your figures. If you answer no, they stay in `.pesa-ledger` and come back when you install
again.

## Something not right?

- **"Not signed in"**: open Pesa Ledger from its shortcut (Applications, the Start menu or the Desktop), not from an
  old browser tab or bookmark.
- **"Your last change wasn't saved"**: Pesa Ledger isn't running, perhaps after a restart. Open it from its shortcut,
  then press **Try again** on the message; your change is still on the page.
- **It won't start:** the log is `ledger.log` in the `.pesa-ledger` folder.
